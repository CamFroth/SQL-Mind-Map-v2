// workspace.js - Multi-query workspace: isolated query parsing, DDL view extraction, and merged cross-query lineage

(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = factory(require('./parser'), require('./audit'));
    } else {
        root.SQLMindMapWorkspace = factory(root.SQLMindMapParser, root.SQLMindMapAudit);
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this), function (SQLMindMapParser, SQLMindMapAudit) {
    'use strict';

    const IDENT = '(?:\\[[^\\]]+\\]|"[^"]+"|`[^`]+`|[\\w#$@]+)';
    const QUALIFIED_NAME = `((?:${IDENT}\\s*\\.\\s*)*${IDENT})`;

    const VIEW_HEADER_RE = new RegExp(
        `^\\s*(?:CREATE\\s+OR\\s+ALTER|CREATE\\s+OR\\s+REPLACE|CREATE|ALTER)\\s+(?:MATERIALIZED\\s+)?VIEW\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${QUALIFIED_NAME}\\s*(\\([^)]*\\))?\\s*(?:WITH\\s+[\\w\\s,]+?\\s+)?AS\\s+(?=SELECT\\b|WITH\\b|\\()`,
        'i'
    );
    const CTAS_HEADER_RE = new RegExp(
        `^\\s*CREATE\\s+(?:OR\\s+REPLACE\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${QUALIFIED_NAME}\\s*(?:WITH\\s*\\([\\s\\S]*?\\)\\s*)?AS\\s+(?=SELECT\\b|WITH\\b|\\()`,
        'i'
    );
    const ROUTINE_RE = /^\s*(?:CREATE\s+OR\s+ALTER|CREATE\s+OR\s+REPLACE|CREATE|ALTER)\s+(?:PROC|PROCEDURE|FUNCTION|TRIGGER)\b/i;

    function cleanPart(part) {
        return (part || '').trim().replace(/^[\[`"]|[\]`"]$/g, '');
    }

    function lastNamePart(qualified) {
        const parts = [];
        const re = new RegExp(IDENT, 'g');
        let m;
        while ((m = re.exec(qualified)) !== null) parts.push(cleanPart(m[0]));
        return parts.length ? parts[parts.length - 1] : cleanPart(qualified);
    }

    // Detect `CREATE VIEW name AS <body>` or `CREATE TABLE name AS <select>` headers
    function detectObjectHeader(sqlText) {
        const clean = SQLMindMapParser.stripCommentsSafe(sqlText || '');
        const trimmedLead = clean.replace(/^[\s;]+/, '');

        const vm = trimmedLead.match(VIEW_HEADER_RE);
        if (vm) {
            const displayName = lastNamePart(vm[1]);
            const explicitCols = vm[2] ?
                vm[2].replace(/^\(|\)$/g, '').split(',').map(c => cleanPart(c).toLowerCase()).filter(Boolean) :
                [];
            return {
                kind: 'view',
                key: displayName.toLowerCase(),
                displayName,
                explicitCols,
                header: vm[0].trim(),
                body: trimmedLead.slice(vm[0].length).replace(/;\s*$/, '')
            };
        }

        const cm = trimmedLead.match(CTAS_HEADER_RE);
        if (cm) {
            const displayName = lastNamePart(cm[1]);
            return {
                kind: 'ctas',
                key: displayName.toLowerCase(),
                displayName,
                explicitCols: [],
                header: cm[0].trim(),
                body: trimmedLead.slice(cm[0].length).replace(/;\s*$/, '')
            };
        }
        return null;
    }

    // Split DDL text into table DDL (for parseDDL), view definitions, and ignored routines (procs/functions/triggers)
    function extractDDLObjects(ddlText) {
        const result = { tableDDL: ddlText || '', views: [], ignoredRoutines: [] };
        if (!ddlText || !ddlText.trim()) return result;

        const statements = SQLMindMapParser.splitBulkScript(ddlText);
        const tableParts = [];
        let removedAny = false;

        statements.forEach(stmt => {
            const clean = SQLMindMapParser.stripCommentsSafe(stmt).trim();
            if (!clean) return;

            if (ROUTINE_RE.test(clean)) {
                const nm = clean.match(/\b(?:PROC|PROCEDURE|FUNCTION|TRIGGER)\s+((?:(?:\[[^\]]+\]|"[^"]+"|`[^`]+`|[\w#$@]+)\s*\.\s*)*(?:\[[^\]]+\]|"[^"]+"|`[^`]+`|[\w#$@]+))/i);
                result.ignoredRoutines.push(nm ? lastNamePart(nm[1]) : 'routine');
                removedAny = true;
                return;
            }

            const header = detectObjectHeader(stmt);
            if (header && header.kind === 'view') {
                const existingIdx = result.views.findIndex(v => v.key === header.key);
                const viewObj = {
                    key: header.key,
                    name: header.displayName,
                    sql: stmt.trim(),
                    body: header.body,
                    header: header.header,
                    explicitCols: header.explicitCols
                };
                if (existingIdx >= 0) result.views[existingIdx] = viewObj;
                else result.views.push(viewObj);
                removedAny = true;
                return;
            }
            tableParts.push(stmt);
        });

        if (removedAny) {
            result.tableDDL = tableParts.map(s => s.trim().replace(/;\s*$/, '')).join(';\n\n') + (tableParts.length ? ';' : '');
        }
        return result;
    }

    // Parse one isolated query unit (query, CREATE VIEW, or CTAS) and audit it before any key renaming
    function parseUnit(unit, ddlSchemas) {
        const header = detectObjectHeader(unit.sql);
        const auditSql = header ? header.body : unit.sql;
        const parsed = SQLMindMapParser.parseSQL(auditSql, ddlSchemas);

        // Apply explicit view column list e.g. CREATE VIEW v (a, b) AS SELECT ...
        if (header && header.explicitCols.length > 0 && parsed.tables.main_query_output) {
            parsed.tables.main_query_output.columns.forEach((col, idx) => {
                if (idx < header.explicitCols.length) col.name = header.explicitCols[idx];
            });
        }

        let audit = null;
        if (SQLMindMapAudit) {
            try {
                audit = SQLMindMapAudit.auditSQL(auditSql, parsed, ddlSchemas);
            } catch (err) {
                audit = null;
            }
        }

        return {
            parsed,
            audit,
            auditSql,
            header,
            target: header ? header.key : null,
            targetDisplayName: header ? header.displayName : null,
            targetKind: header ? header.kind : null
        };
    }

    // Columns a unit produces for downstream queries (views, CTAS, SELECT ... INTO)
    function collectProducedSchemas(unitResult) {
        const produced = {};
        const parsed = unitResult.parsed;
        const addSchema = (key, ent) => {
            if (!ent || !ent.columns || ent.columns.length === 0) return;
            if (ent.columns.some(c => c.name === '*')) return;
            const cols = ent.columns
                .filter(c => c.name && !/^expr_\d+$/.test(c.name))
                .map(c => ({ name: c.name.toLowerCase(), type: 'COL' }));
            if (cols.length === 0) return;
            produced[key] = { name: key, columns: cols, hasDDL: true, rawDDL: null, synthetic: true };
        };

        if (unitResult.target && parsed.tables.main_query_output) {
            addSchema(unitResult.target, parsed.tables.main_query_output);
        }
        Object.entries(parsed.tables).forEach(([k, ent]) => {
            if (ent && (ent.type === 'temp_table' || ent.type === 'table') && ent.sql && !k.startsWith('#')) {
                addSchema(k, ent);
            }
        });
        return produced;
    }

    function referencedSourceKeys(parsed) {
        const keys = new Set();
        Object.entries(parsed.tables).forEach(([k, ent]) => {
            if (!ent || ent.type === 'cte' || ent.type === 'output' || ent.sql) return;
            if (k === 'main_query_output') return;
            keys.add(k);
        });
        return keys;
    }

    function remapKeyList(list, mapKey) {
        return Array.isArray(list) ? list.map(mapKey) : list;
    }

    // Rename entity keys (CTEs, outputs, temp tables) inside a parsed unit in-place
    function applyKeyRename(parsed, renameMap) {
        const mapKey = (k) => (k && Object.prototype.hasOwnProperty.call(renameMap, k) ? renameMap[k] : k);
        const remapAlias = (am) => {
            if (!am) return am;
            const out = {};
            Object.keys(am).forEach(a => { out[a] = mapKey(am[a]); });
            return out;
        };

        const tables = {};
        Object.entries(parsed.tables).forEach(([k, ent]) => {
            if (!ent) return;
            if (ent.aliasMap) ent.aliasMap = remapAlias(ent.aliasMap);
            if (ent.dependencies) ent.dependencies = remapKeyList(ent.dependencies, mapKey);
            (ent.columns || []).forEach(c => {
                if (c.srcTable) c.srcTable = mapKey(c.srcTable);
                if (c.srcTables) c.srcTables = remapKeyList(c.srcTables, mapKey);
                if (c.missingFrom) c.missingFrom = mapKey(c.missingFrom);
                (c.sourceCols || []).forEach(sc => { if (sc.srcTable) sc.srcTable = mapKey(sc.srcTable); });
                if (c.srcCols && c.srcCols !== c.sourceCols) {
                    c.srcCols.forEach(sc => { if (sc.srcTable) sc.srcTable = mapKey(sc.srcTable); });
                }
                (c.unionSources || []).forEach(us => { if (us.srcTable) us.srcTable = mapKey(us.srcTable); });
            });
            tables[mapKey(k)] = ent;
        });

        const ctes = {};
        Object.entries(parsed.ctes || {}).forEach(([k, c]) => {
            if (c && c.dependencies) c.dependencies = remapKeyList(c.dependencies, mapKey);
            ctes[mapKey(k)] = c;
        });

        parsed.tables = tables;
        parsed.ctes = ctes;
        parsed.aliasMap = remapAlias(parsed.aliasMap);
        parsed.joins = (parsed.joins || []).map(j => Object.assign({}, j, {
            source: mapKey(j.source),
            target: mapKey(j.target),
            blockOwner: mapKey(j.blockOwner)
        }));
        parsed.flows = (parsed.flows || []).map(f => Object.assign({}, f, {
            source: mapKey(f.source),
            target: mapKey(f.target)
        }));
        return mapKey;
    }

    function emptyAuditResult() {
        return {
            findings: [],
            byCategory: { cte: [], scans: [], diamond: [], sarg: [], semantics: [] },
            byEntity: {},
            unusedCteCols: new Set(),
            deadCtes: new Set(),
            blocks: {}
        };
    }

    function slugifyName(name) {
        return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
    }

    function runWorkspacePass(units, viewByKey, baseDDL, prevProducedSchemas) {
        const results = units.map(u => {
            const ownTargets = new Set(u.producedKeys || []);
            const synth = {};
            Object.keys(prevProducedSchemas).forEach(k => {
                if (!ownTargets.has(k)) synth[k] = prevProducedSchemas[k];
            });
            const ddlForUnit = Object.assign({}, synth, baseDDL);
            return parseUnit(u, ddlForUnit);
        });

        const nextProduced = {};
        const definedTargets = new Set();
        results.forEach((r, i) => {
            const produced = collectProducedSchemas(r);
            const targetKeys = Object.keys(produced);
            if (r.target && !targetKeys.includes(r.target)) targetKeys.push(r.target);
            Object.entries(r.parsed.tables).forEach(([tk, tent]) => {
                if (tent && tent.sql && tent.type !== 'cte' && tent.type !== 'output' && !targetKeys.includes(tk)) {
                    targetKeys.push(tk);
                }
            });
            units[i].producedKeys = targetKeys;
            targetKeys.forEach(tk => definedTargets.add(tk));
            Object.assign(nextProduced, produced);
        });

        let addedView = false;
        results.forEach(r => {
            referencedSourceKeys(r.parsed).forEach(k => {
                if (viewByKey[k] && !definedTargets.has(k) && !units.some(u => u.kind === 'view' && u.viewKey === k)) {
                    const v = viewByKey[k];
                    units.push({
                        id: `view:${v.key}`,
                        name: v.name,
                        sql: v.sql,
                        kind: 'view',
                        viewKey: v.key
                    });
                    definedTargets.add(k);
                    addedView = true;
                }
            });
        });

        const signature = JSON.stringify(Object.keys(nextProduced).sort().map(k => [k, nextProduced[k].columns.map(c => c.name)]));
        return { results, nextProduced, addedView, signature };
    }

    /**
     * Build merged lineage across isolated query units.
     * @param {Array<{id:string,name:string,sql:string}>} queries
     * @param {string} ddlText
     */
    function buildWorkspaceLineage(queries, ddlText) {
        const ddlObjects = extractDDLObjects(ddlText || '');
        const baseDDL = SQLMindMapParser.parseDDL(ddlObjects.tableDDL || '');

        const units = (queries || [])
            .filter(q => q && q.sql && q.sql.trim())
            .map((q, idx) => ({
                id: q.id || `q${idx + 1}`,
                name: q.name || `Query ${idx + 1}`,
                sql: q.sql,
                kind: 'query',
                isDraft: !!q.isDraft
            }));

        const viewByKey = {};
        ddlObjects.views.forEach(v => { viewByKey[v.key] = v; });

        // Iterative passes: parse units, include referenced DDL views, and feed produced schemas downstream
        let producedSchemas = {};
        let prevSignature = null;
        let results = [];

        for (let pass = 0; pass < 8; pass++) {
            const step = runWorkspacePass(units, viewByKey, baseDDL, producedSchemas);
            results = step.results;
            producedSchemas = step.nextProduced;
            if (!step.addedView && step.signature === prevSignature) break;
            prevSignature = step.signature;
        }

        // Final pass results must align with the final units array
        if (results.length !== units.length) {
            const finalStep = runWorkspacePass(units, viewByKey, baseDDL, producedSchemas);
            results = finalStep.results;
        }

        const isMulti = units.length > 1;
        const merged = { tables: {}, ctes: {}, joins: [], flows: [], aliasMap: {}, diagnosticLogs: [] };
        const mergedAudit = emptyAuditResult();
        const flowKeys = new Set();
        const usedSlugs = new Set();

        units.forEach((u, idx) => {
            const r = results[idx];
            const parsed = r.parsed;

            let slug = u.kind === 'view' ? `v_${slugifyName(u.viewKey)}` : `q${idx + 1}`;
            while (usedSlugs.has(slug)) slug += '_';
            usedSlugs.add(slug);

            const renameMap = {};
            Object.entries(parsed.tables).forEach(([k, ent]) => {
                if (!ent) return;
                if (k === 'main_query_output') {
                    if (r.target) renameMap[k] = r.target;
                    else if (isMulti) renameMap[k] = `output__${slug}`;
                } else if (isMulti && (ent.type === 'cte' || (parsed.ctes && parsed.ctes[k]))) {
                    renameMap[k] = `${k}__${slug}`;
                } else if (isMulti && k.startsWith('#')) {
                    renameMap[k] = `${k}__${slug}`;
                }
            });

            const mapKey = applyKeyRename(parsed, renameMap);
            u.renameMap = renameMap;
            u.outputKey = mapKey('main_query_output');

            // Annotate entities with their defining query
            Object.entries(parsed.tables).forEach(([k, ent]) => {
                const isOwned = ent.type === 'cte' || ent.type === 'output' || ent.sql || k === u.outputKey;
                if (isOwned) {
                    ent.definedIn = u.name;
                    ent.definedInId = u.id;
                }
                if (k === u.outputKey) {
                    if (r.target) {
                        ent.type = r.targetKind === 'view' ? 'view' : 'table';
                        ent.name = r.targetDisplayName;
                        ent.hasDDL = true;
                    } else if (isMulti) {
                        ent.name = u.name;
                    }
                }
            });

            // Merge entities: producers (entities with SQL bodies) take precedence over plain references
            Object.entries(parsed.tables).forEach(([k, ent]) => {
                const existing = merged.tables[k];
                if (!existing) {
                    merged.tables[k] = ent;
                    return;
                }
                const incomingProduces = !!ent.sql || ent.type === 'view';
                const existingProduces = !!existing.sql || existing.type === 'view';
                if (incomingProduces && !existingProduces) {
                    if (!ent.rawDDL && existing.rawDDL) ent.rawDDL = existing.rawDDL;
                    merged.tables[k] = ent;
                } else if (!incomingProduces && !existingProduces) {
                    const incomingScore = (ent.hasDDL && !ent.synthetic ? 1000 : 0) + (ent.columns ? ent.columns.length : 0);
                    const existingScore = (existing.hasDDL && !existing.synthetic ? 1000 : 0) + (existing.columns ? existing.columns.length : 0);
                    if (incomingScore > existingScore) merged.tables[k] = ent;
                }
            });

            Object.entries(parsed.ctes || {}).forEach(([k, c]) => { merged.ctes[k] = c; });
            Object.assign(merged.aliasMap, parsed.aliasMap || {});
            merged.joins.push(...parsed.joins.map(j => Object.assign({}, j, { queryId: u.id })));
            parsed.flows.forEach(f => {
                const fk = `${f.source}->${f.target}`;
                if (flowKeys.has(fk)) return;
                flowKeys.add(fk);
                merged.flows.push(Object.assign({}, f, { queryId: u.id }));
            });
            if (parsed.diagnosticLogs) merged.diagnosticLogs.push(...parsed.diagnosticLogs);

            // Merge audit findings with renamed entity keys
            const auditRes = r.audit || emptyAuditResult();
            u.parsed = parsed;
            u.audit = auditRes;
            u.auditSql = r.auditSql;
            u.header = r.header;
            u.target = r.target;
            u.targetKind = r.targetKind;

            auditRes.findings.forEach(f => {
                const mf = Object.assign({}, f, {
                    queryId: u.id,
                    queryName: u.name,
                    entities: (f.entities || []).map(mapKey)
                });
                mergedAudit.findings.push(mf);
                if (mergedAudit.byCategory[mf.category]) mergedAudit.byCategory[mf.category].push(mf);
                mf.entities.forEach(ek => {
                    if (!mergedAudit.byEntity[ek]) mergedAudit.byEntity[ek] = [];
                    mergedAudit.byEntity[ek].push(mf);
                });
            });
        });

        // Summaries for UI
        const unitSummaries = units.map(u => {
            const writes = [];
            if (u.target) writes.push(u.target);
            Object.entries(u.parsed.tables).forEach(([k, ent]) => {
                if (ent.sql && ent.type !== 'cte' && ent.type !== 'output' && ent.type !== 'view' && k !== u.target) writes.push(ent.name || k);
            });
            const reads = Array.from(new Set(
                u.parsed.flows
                    .map(f => f.source)
                    .filter(s => {
                        const e = u.parsed.tables[s];
                        return e && e.type !== 'cte' && !e.sql && !s.startsWith('#');
                    })
            ));
            return {
                id: u.id,
                name: u.name,
                kind: u.kind,
                isDraft: !!u.isDraft,
                viewKey: u.viewKey || null,
                targetKind: u.targetKind,
                outputKey: u.outputKey,
                writes,
                reads,
                findingCount: u.audit ? u.audit.findings.length : 0
            };
        });

        return {
            parsedData: merged,
            auditResult: mergedAudit,
            ddlSchemas: baseDDL,
            ddlObjects,
            units,
            unitSummaries,
            includedViewKeys: units.filter(u => u.kind === 'view').map(u => u.viewKey)
        };
    }

    return {
        detectObjectHeader,
        extractDDLObjects,
        buildWorkspaceLineage
    };
});
