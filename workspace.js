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
    const PROC_START_RE = /^\s*(?:CREATE\s+OR\s+ALTER|CREATE\s+OR\s+REPLACE|CREATE|ALTER)\s+PROC(?:EDURE)?\b/i;
    const OTHER_ROUTINE_RE = /^\s*(?:CREATE\s+OR\s+ALTER|CREATE\s+OR\s+REPLACE|CREATE|ALTER)\s+(?:FUNCTION|TRIGGER)\b/i;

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

    // Strip outer/nested T-SQL control-flow BEGIN / END wrappers while preserving CASE...END and BEGIN TRAN
    function unwrapProcBody(bodySql) {
        if (!bodySql || !bodySql.trim()) return '';
        const tokens = SQLMindMapParser.tokenizeSQL(bodySql);
        const dropIndices = new Set();
        let parenDepth = 0;
        let caseDepth = 0;
        const beginStack = [];

        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i];
            if (t.type === 'PUNCTUATION' && t.value === '(') {
                parenDepth++;
                continue;
            }
            if (t.type === 'PUNCTUATION' && t.value === ')' && parenDepth > 0) {
                parenDepth--;
                continue;
            }
            if (parenDepth !== 0) continue;

            if (t.type === 'KEYWORD' && t.value === 'GO') {
                dropIndices.add(i);
                continue;
            }

            if (t.type === 'KEYWORD' && t.value === 'CASE') {
                caseDepth++;
                continue;
            }

            if (t.type === 'KEYWORD' && t.value === 'BEGIN') {
                let k = i + 1;
                while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                const nextUp = k < tokens.length ? (tokens[k].value || '').toUpperCase() : '';
                if (['TRAN', 'TRANSACTION', 'DISTRIBUTED', 'DIALOG', 'CONVERSATION', 'WORK'].includes(nextUp) ||
                    (tokens[k] && tokens[k].type === 'PUNCTUATION' && tokens[k].value === ';')) {
                    continue;
                }
                dropIndices.add(i);
                beginStack.push(i);
                if (nextUp === 'TRY' || nextUp === 'CATCH') {
                    dropIndices.add(k);
                }
                continue;
            }

            if (t.type === 'KEYWORD' && t.value === 'END') {
                if (caseDepth > 0) {
                    caseDepth--;
                    continue;
                }
                if (beginStack.length > 0) {
                    beginStack.pop();
                    dropIndices.add(i);
                    let k = i + 1;
                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    const nextUp = k < tokens.length ? (tokens[k].value || '').toUpperCase() : '';
                    if (nextUp === 'TRY' || nextUp === 'CATCH') {
                        dropIndices.add(k);
                    }
                    let semi = (nextUp === 'TRY' || nextUp === 'CATCH') ? k + 1 : k;
                    while (semi < tokens.length && tokens[semi].type === 'WHITESPACE') semi++;
                    if (semi < tokens.length && tokens[semi].type === 'PUNCTUATION' && tokens[semi].value === ';') {
                        dropIndices.add(semi);
                    }
                }
            }
        }

        const out = [];
        for (let i = 0; i < tokens.length; i++) {
            if (!dropIndices.has(i)) {
                out.push(tokens[i].original || tokens[i].value);
            } else {
                out.push(' ');
            }
        }
        return out.join('');
    }

    // Detect `CREATE [OR ALTER] PROC[EDURE] name [params...] AS <body>`
    function detectProcHeader(sqlText) {
        if (!sqlText || !PROC_START_RE.test(SQLMindMapParser.stripCommentsSafe(sqlText))) return null;
        const tokens = SQLMindMapParser.tokenizeSQL(sqlText);
        let i = 0;
        const skipWs = (idx) => {
            while (idx < tokens.length && (tokens[idx].type === 'WHITESPACE' || tokens[idx].type === 'COMMENT')) idx++;
            return idx;
        };

        i = skipWs(i);
        // Skip CREATE / ALTER / OR / REPLACE
        while (i < tokens.length && tokens[i].type === 'KEYWORD' && ['CREATE', 'ALTER'].includes(tokens[i].value)) {
            i = skipWs(i + 1);
            if (i < tokens.length && (tokens[i].value || '').toUpperCase() === 'OR') {
                i = skipWs(i + 1);
                if (i < tokens.length && ['ALTER', 'REPLACE'].includes((tokens[i].value || '').toUpperCase())) {
                    i = skipWs(i + 1);
                }
            }
        }
        if (i >= tokens.length || tokens[i].type !== 'KEYWORD' || !['PROC', 'PROCEDURE'].includes(tokens[i].value)) {
            return null;
        }
        i = skipWs(i + 1);

        const nameParts = [];
        while (i < tokens.length) {
            const tk = tokens[i];
            if (tk.type === 'WHITESPACE' || tk.type === 'COMMENT') { i++; continue; }
            if (tk.type === 'IDENTIFIER' || (tk.type === 'KEYWORD' && tk.value !== 'AS' && tk.value !== 'WITH')) {
                nameParts.push(cleanPart(tk.cleanValue || tk.original || tk.value));
                i++;
                const dotCheck = skipWs(i);
                if (dotCheck < tokens.length && tokens[dotCheck].value === '.') {
                    i = dotCheck + 1;
                } else {
                    break;
                }
            } else {
                break;
            }
        }
        if (nameParts.length === 0) return null;
        const displayName = nameParts[nameParts.length - 1];

        // Scan at parenDepth 0 until top-level AS separating header/params from procedure body
        let depth = 0;
        let asTokIdx = -1;
        while (i < tokens.length) {
            const tk = tokens[i];
            if (tk.type === 'PUNCTUATION' && tk.value === '(') depth++;
            else if (tk.type === 'PUNCTUATION' && tk.value === ')' && depth > 0) depth--;
            else if (depth === 0 && tk.type === 'KEYWORD' && tk.value === 'AS') {
                asTokIdx = i;
                break;
            }
            i++;
        }
        if (asTokIdx === -1) return null;

        const bodyStart = tokens[asTokIdx].end;
        const header = sqlText.slice(0, bodyStart).trim();
        const body = sqlText.slice(bodyStart).trim();
        return {
            kind: 'procedure',
            key: displayName.toLowerCase(),
            displayName,
            explicitCols: [],
            header,
            body,
            unwrappedBody: unwrapProcBody(body)
        };
    }

    // Detect `CREATE VIEW name AS <body>`, `CREATE TABLE name AS <select>`, or `CREATE PROCEDURE ... AS <body>`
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

        const pm = detectProcHeader(sqlText);
        if (pm) return pm;
        return null;
    }

    // Split DDL text into table DDL (for parseDDL), view definitions, procedure definitions, and ignored routines
    function extractDDLObjects(ddlText) {
        const result = { tableDDL: ddlText || '', views: [], procedures: [], ignoredRoutines: [] };
        if (!ddlText || !ddlText.trim()) return result;

        const statements = SQLMindMapParser.splitBulkScript(ddlText);
        const tableParts = [];
        let removedAny = false;

        statements.forEach(stmt => {
            const clean = SQLMindMapParser.stripCommentsSafe(stmt).trim();
            if (!clean) return;

            if (OTHER_ROUTINE_RE.test(clean)) {
                const nm = clean.match(/\b(?:FUNCTION|TRIGGER)\s+((?:(?:\[[^\]]+\]|"[^"]+"|`[^`]+`|[\w#$@]+)\s*\.\s*)*(?:\[[^\]]+\]|"[^"]+"|`[^`]+`|[\w#$@]+))/i);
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

            if (header && header.kind === 'procedure') {
                const existingPIdx = result.procedures.findIndex(p => p.key === header.key);
                const procObj = {
                    key: header.key,
                    name: header.displayName,
                    sql: stmt.trim(),
                    body: header.body,
                    unwrappedBody: header.unwrappedBody,
                    header: header.header
                };
                if (existingPIdx >= 0) result.procedures[existingPIdx] = procObj;
                else result.procedures.push(procObj);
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

    // Discover permanent table targets written by a procedure body (INSERT INTO, SELECT INTO, UPDATE, MERGE)
    function extractProcWriteTargets(parsed) {
        const writes = [];
        if (!parsed || !parsed.tables) return writes;
        Object.entries(parsed.tables).forEach(([k, ent]) => {
            if (!ent || ent.type === 'cte' || ent.type === 'output' || k.startsWith('#')) return;
            const isFlowTarget = (parsed.flows || []).some(f => f.target === k);
            if ((ent.sql || isFlowTarget) && !writes.includes(k)) {
                writes.push(k);
            }
        });
        return writes;
    }

    function detectExplicitExecCalls(sqlText, procByKey) {
        const found = new Set();
        if (!sqlText || !procByKey) return found;
        const clean = SQLMindMapParser.stripCommentsSafe(sqlText);
        const re = /\bEXEC(?:UTE)?\s+((?:(?:\[[^\]]+\]|"[^"]+"|`[^`]+`|[\w#$@]+)\s*\.\s*)*(?:\[[^\]]+\]|"[^"]+"|`[^`]+`|[\w#$@]+))/gi;
        let m;
        while ((m = re.exec(clean)) !== null) {
            const pKey = lastNamePart(m[1]).toLowerCase();
            if (procByKey[pKey]) found.add(pKey);
        }
        return found;
    }

    // Parse one isolated query unit (query, CREATE VIEW, CTAS, or CREATE PROCEDURE) before key renaming
    function parseUnit(unit, ddlSchemas) {
        const header = detectObjectHeader(unit.sql);
        const auditSql = unit.kind === 'procedure' ?
            (unit.unwrappedBody || (header ? header.unwrappedBody : unit.sql)) :
            (header ? (header.unwrappedBody || header.body) : unit.sql);
        const parsed = SQLMindMapParser.parseSQL(auditSql, ddlSchemas);

        // Apply explicit view column list e.g. CREATE VIEW v (a, b) AS SELECT ...
        if (header && header.explicitCols.length > 0 && parsed.tables.main_query_output) {
            parsed.tables.main_query_output.columns.forEach((col, idx) => {
                if (idx < header.explicitCols.length) col.name = header.explicitCols[idx];
            });
        }

        // For procedure units that already write to permanent tables, drop stray main_query_output from SET/diagnostic SELECTs
        const isProcUnit = unit.kind === 'procedure' || (header && header.kind === 'procedure');
        const procWrites = isProcUnit ? extractProcWriteTargets(parsed) : [];
        if (isProcUnit && procWrites.length > 0 && parsed.tables.main_query_output) {
            delete parsed.tables.main_query_output;
            parsed.flows = (parsed.flows || []).filter(f => f.source !== 'main_query_output' && f.target !== 'main_query_output');
            parsed.joins = (parsed.joins || []).filter(j => j.blockOwner !== 'main_query_output');
        }

        let audit = null;
        if (SQLMindMapAudit && !isProcUnit) {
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
            procWrites,
            target: (header && header.kind !== 'procedure') ? header.key : null,
            targetDisplayName: (header && header.kind !== 'procedure') ? header.displayName : null,
            targetKind: header ? header.kind : null
        };
    }

    // Columns a unit produces for downstream queries (views, CTAS, INSERT INTO, SELECT ... INTO)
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
        (parsed.flows || []).forEach(f => {
            const srcEnt = parsed.tables[f.source];
            if (srcEnt && srcEnt.type !== 'cte' && srcEnt.type !== 'output' && !f.source.startsWith('#')) {
                keys.add(f.source);
            }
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

    function runWorkspacePass(units, viewByKey, procByKey, procByWriteTarget, explicitProcKeys, includeUnreferencedDeps, baseDDL, prevProducedSchemas) {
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
            (r.procWrites || []).forEach(wk => {
                if (!targetKeys.includes(wk)) targetKeys.push(wk);
            });
            units[i].producedKeys = targetKeys;
            targetKeys.forEach(tk => definedTargets.add(tk));
            Object.assign(nextProduced, produced);
        });

        let addedDep = false;

        // 1. Always include DDL procedures explicitly called via EXEC/EXECUTE
        explicitProcKeys.forEach(pKey => {
            const p = procByKey[pKey];
            if (p && !units.some(u => u.kind === 'procedure' && u.procKey === pKey)) {
                units.push({
                    id: `proc:${p.key}`,
                    name: p.name,
                    sql: p.sql,
                    unwrappedBody: p.unwrappedBody,
                    kind: 'procedure',
                    procKey: p.key,
                    isUnreferencedDep: false
                });
                addedDep = true;
            }
        });

        // 2. Include DDL views and (when toggled ON) unreferenced DDL stored procedures defining upstream tables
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
                    addedDep = true;
                } else if (includeUnreferencedDeps && procByWriteTarget[k] && !definedTargets.has(k)) {
                    procByWriteTarget[k].forEach(p => {
                        if (!units.some(u => u.kind === 'procedure' && u.procKey === p.key)) {
                            units.push({
                                id: `proc:${p.key}`,
                                name: p.name,
                                sql: p.sql,
                                unwrappedBody: p.unwrappedBody,
                                kind: 'procedure',
                                procKey: p.key,
                                isUnreferencedDep: !explicitProcKeys.has(p.key)
                            });
                            (p.writes || []).forEach(wk => definedTargets.add(wk));
                            addedDep = true;
                        }
                    });
                }
            });
        });

        const signature = JSON.stringify(Object.keys(nextProduced).sort().map(k => [k, nextProduced[k].columns.map(c => c.name)]));
        return { results, nextProduced, addedDep, signature };
    }

    /**
     * Build merged lineage across isolated query units.
     * @param {Array<{id:string,name:string,sql:string}>} queries
     * @param {string} ddlText
     * @param {{includeUnreferencedDeps?:boolean}} options
     */
    function buildWorkspaceLineage(queries, ddlText, options = {}) {
        const includeUnreferencedDeps = options.includeUnreferencedDeps !== false;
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

        const procByKey = {};
        const procByWriteTarget = {};
        const explicitProcKeys = new Set();

        ddlObjects.procedures.forEach(p => {
            procByKey[p.key] = p;
            const parsedProc = SQLMindMapParser.parseSQL(p.unwrappedBody || '', baseDDL);
            p.writes = extractProcWriteTargets(parsedProc);
            p.reads = Array.from(referencedSourceKeys(parsedProc));
            p.writes.forEach(wt => {
                if (!procByWriteTarget[wt]) procByWriteTarget[wt] = [];
                procByWriteTarget[wt].push(p);
            });
        });

        units.forEach(u => {
            detectExplicitExecCalls(u.sql, procByKey).forEach(pk => explicitProcKeys.add(pk));
            const hdr = detectObjectHeader(u.sql);
            if (hdr && hdr.kind === 'procedure') {
                u.kind = 'procedure';
                u.procKey = hdr.key;
                u.unwrappedBody = hdr.unwrappedBody;
            }
        });

        // Iterative passes: parse units, include referenced views & procedures, and feed produced schemas downstream
        let producedSchemas = {};
        let prevSignature = null;
        let results = [];

        for (let pass = 0; pass < 8; pass++) {
            const step = runWorkspacePass(
                units,
                viewByKey,
                procByKey,
                procByWriteTarget,
                explicitProcKeys,
                includeUnreferencedDeps,
                baseDDL,
                producedSchemas
            );
            results = step.results;
            producedSchemas = step.nextProduced;
            if (!step.addedDep && step.signature === prevSignature) break;
            prevSignature = step.signature;
        }

        // Final pass results must align with the final units array
        if (results.length !== units.length) {
            const finalStep = runWorkspacePass(
                units,
                viewByKey,
                procByKey,
                procByWriteTarget,
                explicitProcKeys,
                includeUnreferencedDeps,
                baseDDL,
                producedSchemas
            );
            results = finalStep.results;
        }

        // Compute all unreferenced DDL procedures that could supply upstream lineage for active tables
        const unreferencedProcKeys = new Set();
        const probeTargets = new Set();
        const userDefinedTargets = new Set();
        results.forEach((r, idx) => {
            if (units[idx].kind === 'procedure') return;
            referencedSourceKeys(r.parsed).forEach(rk => probeTargets.add(rk));
            if (r.target) userDefinedTargets.add(r.target);
        });
        const queue = Array.from(probeTargets);
        const visitedTargets = new Set();
        while (queue.length > 0) {
            const tk = queue.shift();
            if (visitedTargets.has(tk)) continue;
            visitedTargets.add(tk);
            if (userDefinedTargets.has(tk)) continue;
            const producers = procByWriteTarget[tk] || [];
            producers.forEach(p => {
                if (!explicitProcKeys.has(p.key)) unreferencedProcKeys.add(p.key);
                (p.reads || []).forEach(rk => {
                    if (!visitedTargets.has(rk)) queue.push(rk);
                });
            });
        }

        const isMulti = units.length > 1;
        const merged = { tables: {}, ctes: {}, joins: [], flows: [], aliasMap: {}, diagnosticLogs: [] };
        const mergedAudit = emptyAuditResult();
        const flowKeys = new Set();
        const usedSlugs = new Set();

        units.forEach((u, idx) => {
            const r = results[idx];
            const parsed = r.parsed;

            let slug = u.kind === 'view' ?
                `v_${slugifyName(u.viewKey)}` :
                (u.kind === 'procedure' ? `p_${slugifyName(u.procKey || u.name)}` : `q${idx + 1}`);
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
            u.outputKey = parsed.tables[mapKey('main_query_output')] ? mapKey('main_query_output') : null;

            // Annotate entities with their defining query / view / stored procedure
            Object.entries(parsed.tables).forEach(([k, ent]) => {
                const isFlowTarget = (parsed.flows || []).some(f => f.target === k);
                const isOwned = ent.type === 'cte' || ent.type === 'output' || ent.sql || (u.kind === 'procedure' && isFlowTarget) || (u.outputKey && k === u.outputKey);
                if (isOwned) {
                    ent.definedIn = u.kind === 'procedure' ? `${u.name} (Stored Proc)` : u.name;
                    ent.definedInId = u.id;
                    if (u.isUnreferencedDep) ent.fromUnreferencedProc = true;
                }
                if (u.outputKey && k === u.outputKey) {
                    if (r.target) {
                        ent.type = r.targetKind === 'view' ? 'view' : 'table';
                        ent.name = r.targetDisplayName;
                        ent.hasDDL = true;
                    } else if (isMulti) {
                        ent.name = u.kind === 'procedure' ? `${u.name} (Proc Output)` : u.name;
                    }
                }
            });

            // Merge entities: producers (entities with SQL bodies or procedure targets) take precedence over plain references
            Object.entries(parsed.tables).forEach(([k, ent]) => {
                const existing = merged.tables[k];
                if (!existing) {
                    merged.tables[k] = ent;
                    return;
                }
                const incomingProduces = !!ent.sql || ent.type === 'view' || !!ent.definedIn;
                const existingProduces = !!existing.sql || existing.type === 'view' || !!existing.definedIn;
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
            includedViewKeys: units.filter(u => u.kind === 'view').map(u => u.viewKey),
            includedProcKeys: units.filter(u => u.kind === 'procedure').map(u => u.procKey),
            unreferencedProcKeys: Array.from(unreferencedProcKeys)
        };
    }

    return {
        detectObjectHeader,
        extractDDLObjects,
        buildWorkspaceLineage
    };
});
