// audit.js - Deterministic T-SQL & ANSI SQL Query Audit & Refactoring Engine

(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        const parser = require('./parser');
        module.exports = factory(parser);
    } else {
        root.SQLMindMapAudit = factory(root.SQLMindMapParser);
    }
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this), function (SQLMindMapParser) {
    'use strict';

    const CATEGORIES = {
        ALL: 'all',
        CTE: 'cte',
        SCANS: 'scans',
        DIAMOND: 'diamond',
        SARG: 'sarg',
        SEMANTICS: 'semantics'
    };

    const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };

    // Build 1-based line number lookup from character offset
    function buildLineOffsets(text) {
        const starts = [0];
        for (let i = 0; i < text.length; i++) {
            if (text[i] === '\n') starts.push(i + 1);
        }
        return {
            lineAt(offset) {
                let lo = 0;
                let hi = starts.length - 1;
                while (lo <= hi) {
                    const mid = (lo + hi) >> 1;
                    if (starts[mid] <= offset) lo = mid + 1;
                    else hi = mid - 1;
                }
                return hi + 1;
            },
            starts
        };
    }

    function cleanIdent(tokOrStr) {
        if (!tokOrStr) return '';
        if (typeof tokOrStr === 'string') {
            return tokOrStr.replace(/^[`"\[]|[`"\]]$/g, '').replace(/\]\]/g, ']').trim().toLowerCase();
        }
        const raw = tokOrStr.cleanValue || tokOrStr.original || tokOrStr.value || '';
        return raw.replace(/^[`"\[]|[`"\]]$/g, '').replace(/\]\]/g, ']').trim().toLowerCase();
    }

    // Extract top-level clauses & exact SELECT item spans inside a SELECT query token slice
    function analyzeBlockTokens(blockTokens, baseOffset, lineHelper) {
        const clauses = {
            select: [],
            from: [],
            where: [],
            groupBy: [],
            having: [],
            orderBy: [],
            hasTopOrOffset: false,
            hasDistinct: false,
            hasUnionNoAll: false,
            unionNoAllLines: []
        };
        const selectItems = [];

        // Locate top-level clauses at paren depth 0 (within first SELECT arm for selectItems, across arms for clauses)
        let depth = 0;
        let currentClause = null;
        let firstArmSelectStart = -1;
        let firstArmSelectEnd = -1;
        let seenFirstFrom = false;

        for (let i = 0; i < blockTokens.length; i++) {
            const t = blockTokens[i];
            if (t.type === 'PUNCTUATION' && t.value === '(') {
                depth++;
            } else if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) {
                depth--;
            }

            if (depth === 0 && t.type === 'KEYWORD') {
                const kw = t.value;
                if (kw === 'TOP' || kw === 'OFFSET' || kw === 'FETCH') {
                    clauses.hasTopOrOffset = true;
                }
                if (kw === 'UNION') {
                    let k = i + 1;
                    while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    const isAll = k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'ALL';
                    if (!isAll) {
                        clauses.hasUnionNoAll = true;
                        clauses.unionNoAllLines.push(lineHelper.lineAt(baseOffset + t.start));
                    }
                    if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) {
                        firstArmSelectEnd = i;
                    }
                    currentClause = null;
                    continue;
                }
                if (kw === 'INTERSECT' || kw === 'EXCEPT') {
                    if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) {
                        firstArmSelectEnd = i;
                    }
                    currentClause = null;
                    continue;
                }
                if (kw === 'SELECT') {
                    currentClause = 'select';
                    let k = i + 1;
                    while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'DISTINCT') {
                        clauses.hasDistinct = true;
                        k++;
                        while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    }
                    if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'ALL') {
                        k++;
                        while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    }
                    if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'TOP') {
                        clauses.hasTopOrOffset = true;
                        k++;
                        while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                        if (k < blockTokens.length && blockTokens[k].value === '(') {
                            let td = 1; k++;
                            while (k < blockTokens.length && td > 0) {
                                if (blockTokens[k].value === '(') td++;
                                if (blockTokens[k].value === ')') td--;
                                k++;
                            }
                        } else if (k < blockTokens.length) {
                            k++;
                        }
                        while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                        if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'PERCENT') k++;
                        while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                        if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'WITH') {
                            let n2 = k + 1;
                            while (n2 < blockTokens.length && (blockTokens[n2].type === 'WHITESPACE' || blockTokens[n2].type === 'COMMENT')) n2++;
                            if (n2 < blockTokens.length && blockTokens[n2].type === 'KEYWORD' && blockTokens[n2].value === 'TIES') k = n2 + 1;
                        }
                    }
                    if (firstArmSelectStart === -1) {
                        firstArmSelectStart = k;
                    }
                    i = k - 1;
                    continue;
                }
                if (kw === 'FROM') {
                    if (firstArmSelectStart !== -1 && !seenFirstFrom && firstArmSelectEnd === -1) {
                        firstArmSelectEnd = i;
                        seenFirstFrom = true;
                    }
                    currentClause = 'from';
                    continue;
                }
                if (kw === 'WHERE') {
                    if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) firstArmSelectEnd = i;
                    currentClause = 'where';
                    continue;
                }
                if (kw === 'GROUP') {
                    if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) firstArmSelectEnd = i;
                    currentClause = 'groupBy';
                    let k = i + 1;
                    while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'BY') i = k;
                    continue;
                }
                if (kw === 'HAVING') {
                    if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) firstArmSelectEnd = i;
                    currentClause = 'having';
                    continue;
                }
                if (kw === 'ORDER') {
                    if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) firstArmSelectEnd = i;
                    currentClause = 'orderBy';
                    let k = i + 1;
                    while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'BY') i = k;
                    continue;
                }
            }

            if (depth === 0 && t.type === 'PUNCTUATION' && t.value === ';') {
                if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) firstArmSelectEnd = i;
                currentClause = null;
                continue;
            }

            if (currentClause && clauses[currentClause]) {
                clauses[currentClause].push(t);
            }
        }

        if (firstArmSelectStart !== -1 && firstArmSelectEnd === -1) {
            firstArmSelectEnd = blockTokens.length;
        }

        // Split first-arm SELECT items with exact offsets & line numbers
        if (firstArmSelectStart !== -1 && firstArmSelectEnd > firstArmSelectStart) {
            let d = 0;
            let itemToks = [];
            for (let k = firstArmSelectStart; k < firstArmSelectEnd; k++) {
                const tk = blockTokens[k];
                if (tk.type === 'PUNCTUATION' && tk.value === '(') d++;
                if (tk.type === 'PUNCTUATION' && tk.value === ')' && d > 0) d--;
                if (d === 0 && tk.type === 'PUNCTUATION' && tk.value === ',') {
                    selectItems.push({ tokens: itemToks, commaToken: tk });
                    itemToks = [];
                    continue;
                }
                itemToks.push(tk);
            }
            if (itemToks.length > 0) {
                selectItems.push({ tokens: itemToks, commaToken: null });
            }
        }

        const parsedItems = selectItems.map((raw, idx) => {
            const nonWs = raw.tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
            if (nonWs.length === 0) return null;
            const firstTok = nonWs[0];
            const lastTok = raw.commaToken || nonWs[nonWs.length - 1];
            const exprLastTok = nonWs[nonWs.length - 1];

            // Determine output column name for this item
            let colName = `expr_${idx}`;
            if (nonWs.length >= 3 && nonWs[1].type === 'OPERATOR' && nonWs[1].value === '=') {
                colName = cleanIdent(nonWs[0]).replace(/^@+/, '');
            } else if (nonWs.length >= 2 && nonWs[nonWs.length - 2].type === 'KEYWORD' && nonWs[nonWs.length - 2].value === 'AS') {
                colName = cleanIdent(nonWs[nonWs.length - 1]);
            } else if (nonWs.length >= 3 && nonWs[nonWs.length - 2].value === '.') {
                colName = cleanIdent(nonWs[nonWs.length - 1]);
            } else if (nonWs.length === 1) {
                colName = cleanIdent(nonWs[0]);
            } else if (nonWs.length >= 2 && (nonWs[nonWs.length - 1].type === 'IDENTIFIER' || nonWs[nonWs.length - 1].type === 'STRING')) {
                const prev = nonWs[nonWs.length - 2];
                if (prev.value === ')' || prev.type === 'NUMBER' || prev.type === 'STRING' || prev.type === 'IDENTIFIER' || prev.value === 'END' || prev.type === 'KEYWORD') {
                    const cand = cleanIdent(nonWs[nonWs.length - 1]);
                    if (!['asc', 'desc', 'nulls', 'first', 'last', 'end'].includes(cand)) {
                        colName = cand;
                    }
                }
            }

            const isStar = nonWs.some(t => t.type === 'OPERATOR' && t.value === '*' &&
                !(nonWs.some(p => p.value === '(')));

            return {
                index: idx,
                colName: colName.toLowerCase(),
                isStar: isStar || colName === '*' || /\.\*$/.test(nonWs.map(t => t.value).join('')),
                tokens: nonWs,
                startOffset: baseOffset + firstTok.start,
                exprEndOffset: baseOffset + exprLastTok.end,
                endOffsetWithComma: baseOffset + lastTok.end,
                commaToken: raw.commaToken,
                startLine: lineHelper.lineAt(baseOffset + firstTok.start),
                endLine: lineHelper.lineAt(baseOffset + lastTok.end)
            };
        }).filter(Boolean);

        return { clauses, selectItems: parsedItems };
    }

    // Locate all CTE declarations and the main query block in sqlText using tokens
    function locateQueryBlocks(sqlText) {
        const blocks = {};
        const cteOrder = [];
        const lineHelper = buildLineOffsets(sqlText);
        const tokens = SQLMindMapParser.tokenizeSQL(sqlText);

        let i = 0;
        // Skip leading whitespace, comments, semicolons, and preamble DDL/SET/DECLARE/USE statements before WITH/SELECT
        while (i < tokens.length) {
            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT' || (tokens[i].type === 'PUNCTUATION' && tokens[i].value === ';') || (tokens[i].type === 'KEYWORD' && tokens[i].value === 'GO'))) {
                i++;
            }
            if (i >= tokens.length) break;
            if (tokens[i].type === 'KEYWORD' && ['CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'DECLARE', 'SET'].includes(tokens[i].value)) {
                let d = 0;
                while (i < tokens.length) {
                    if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') d++;
                    else if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === ')' && d > 0) d--;
                    else if (d === 0 && tokens[i].type === 'PUNCTUATION' && tokens[i].value === ';') {
                        i++;
                        break;
                    }
                    i++;
                }
                continue;
            }
            if (tokens[i].type === 'IDENTIFIER' && tokens[i].value.toUpperCase() === 'USE') {
                while (i < tokens.length && !(tokens[i].type === 'PUNCTUATION' && tokens[i].value === ';')) i++;
                continue;
            }
            break;
        }

        let mainStartIdx = i;

        if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'WITH') {
            const withToken = tokens[i];
            let j = i + 1;
            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'RECURSIVE') {
                j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            }

            while (j < tokens.length) {
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j >= tokens.length) break;

                const nameTok = tokens[j];
                if (nameTok.type !== 'IDENTIFIER' && nameTok.type !== 'KEYWORD') break;
                const cteName = cleanIdent(nameTok);
                const cteDeclStart = nameTok.start;
                j++;

                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                // Optional explicit CTE column list (col1, col2)
                const explicitColNames = [];
                if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                    j++;
                    while (j < tokens.length) {
                        if (tokens[j].type === 'IDENTIFIER' || tokens[j].type === 'KEYWORD') {
                            explicitColNames.push(cleanIdent(tokens[j]));
                        }
                        if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === ')') {
                            j++;
                            break;
                        }
                        j++;
                    }
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                }

                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'AS') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        let pDepth = 1;
                        const bodyOpenTok = tokens[j];
                        j++;
                        const bodyStartIdx = j;
                        while (j < tokens.length && pDepth > 0) {
                            if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') pDepth++;
                            if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === ')') {
                                pDepth--;
                                if (pDepth === 0) break;
                            }
                            j++;
                        }
                        const bodyEndIdx = j;
                        const closeParenTok = tokens[j] || tokens[tokens.length - 1];
                        const bodyTokens = tokens.slice(bodyStartIdx, bodyEndIdx);
                        const analyzed = analyzeBlockTokens(bodyTokens, 0, lineHelper);

                        if (explicitColNames.length > 0) {
                            analyzed.selectItems.forEach((si, idx) => {
                                if (idx < explicitColNames.length) si.colName = explicitColNames[idx];
                            });
                        }

                        j++; // skip ')'
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                        let commaTok = null;
                        if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === ',') {
                            commaTok = tokens[j];
                            j++;
                        }

                        blocks[cteName] = {
                            name: cteName,
                            type: 'cte',
                            withStartOffset: withToken.start,
                            declStartOffset: cteDeclStart,
                            declEndOffset: closeParenTok.end,
                            declEndWithCommaOffset: commaTok ? commaTok.end : closeParenTok.end,
                            bodyStartOffset: bodyOpenTok.end,
                            bodyEndOffset: closeParenTok.start,
                            startLine: lineHelper.lineAt(cteDeclStart),
                            endLine: lineHelper.lineAt(closeParenTok.end),
                            tokens: bodyTokens,
                            clauses: analyzed.clauses,
                            selectItems: analyzed.selectItems
                        };
                        cteOrder.push(cteName);

                        if (commaTok) {
                            continue;
                        } else {
                            mainStartIdx = j;
                            break;
                        }
                    }
                }
                break;
            }
        }

        const mainTokens = tokens.slice(mainStartIdx);
        if (mainTokens.length > 0) {
            const firstNonWs = mainTokens.find(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT') || mainTokens[0];
            const lastNonWs = mainTokens.slice().reverse().find(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT') || mainTokens[mainTokens.length - 1];
            const analyzedMain = analyzeBlockTokens(mainTokens, 0, lineHelper);
            blocks.main_query_output = {
                name: 'main_query_output',
                type: 'output',
                declStartOffset: firstNonWs.start,
                declEndOffset: lastNonWs.end,
                startLine: lineHelper.lineAt(firstNonWs.start),
                endLine: lineHelper.lineAt(lastNonWs.end),
                tokens: mainTokens,
                clauses: analyzedMain.clauses,
                selectItems: analyzedMain.selectItems
            };
        }

        return { blocks, cteOrder, tokens, lineHelper };
    }

    // Extract all column references `(resolvedEntity, colName)` within a token array
    function extractColumnRefsFromTokens(toks, aliasMap, candidateEntities, parsedData) {
        const refs = []; // { entity, col, rawPrefix }
        const nonWs = toks.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');

        const SQL_SKIP = new Set([
            'SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'BY', 'HAVING', 'AS', 'ON', 'AND', 'OR',
            'NOT', 'IN', 'IS', 'NULL', 'LIKE', 'BETWEEN', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE',
            'END', 'ASC', 'DESC', 'DISTINCT', 'ALL', 'TOP', 'PERCENT', 'OVER', 'PARTITION', 'JOIN',
            'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'APPLY', 'CAST', 'CONVERT',
            'TRY_CAST', 'TRY_CONVERT', 'VARCHAR', 'NVARCHAR', 'INT', 'BIGINT', 'DECIMAL', 'NUMERIC',
            'FLOAT', 'DATE', 'DATETIME', 'DATETIME2', 'BIT', 'MONEY', 'CHAR', 'NCHAR'
        ]);

        const DATEPART_FUNCS = new Set([
            'DATEPART', 'DATEDIFF', 'DATEDIFF_BIG', 'DATEADD', 'DATENAME', 'DATETRUNC'
        ]);

        for (let i = 0; i < nonWs.length; i++) {
            const t = nonWs[i];

            // Skip table names & aliases right after FROM / JOIN / APPLY inside subqueries
            if (t.type === 'KEYWORD' && (t.value === 'FROM' || t.value === 'JOIN' || t.value === 'APPLY')) {
                let s = i + 1;
                while (s < nonWs.length && (nonWs[s].type === 'IDENTIFIER' || nonWs[s].type === 'KEYWORD')) {
                    if (['ON', 'WHERE', 'GROUP', 'ORDER', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'CROSS'].includes(nonWs[s].value)) break;
                    s++;
                    if (s < nonWs.length && nonWs[s].value === '.') s++;
                    else break;
                }
                if (s < nonWs.length && nonWs[s].type === 'KEYWORD' && nonWs[s].value === 'AS') s++;
                if (s < nonWs.length && nonWs[s].type === 'IDENTIFIER') s++;
                i = s - 1;
                continue;
            }

            // Skip DATEPART unit argument
            if (i >= 2 && nonWs[i - 1].value === '(' && DATEPART_FUNCS.has((nonWs[i - 2].value || '').toUpperCase())) {
                continue;
            }

            if (t.type === 'IDENTIFIER' || (t.type === 'KEYWORD' && !SQL_SKIP.has(t.value))) {
                const firstName = cleanIdent(t);
                if (!firstName || firstName.startsWith('@')) continue;

                // Dotted chain e.g. a.col or a.* or dbo.tbl.col
                const chain = [firstName];
                let endI = i;
                while (endI + 2 < nonWs.length && nonWs[endI + 1].value === '.') {
                    const nextTok = nonWs[endI + 2];
                    if (nextTok.value === '*') {
                        chain.push('*');
                        endI += 2;
                        break;
                    }
                    if (nextTok.type === 'IDENTIFIER' || nextTok.type === 'KEYWORD') {
                        chain.push(cleanIdent(nextTok));
                        endI += 2;
                    } else {
                        break;
                    }
                }

                // Function call check
                if (endI + 1 < nonWs.length && nonWs[endI + 1].value === '(') {
                    i = endI;
                    continue;
                }

                if (chain.length >= 2) {
                    const prefix = chain[chain.length - 2];
                    const col = chain[chain.length - 1];
                    const resolved = (aliasMap && aliasMap[prefix]) || prefix;
                    refs.push({ entity: resolved, col, rawPrefix: prefix });
                    i = endI;
                    continue;
                }

                // Unqualified identifier: resolve against candidateEntities in this block
                if (t.type === 'IDENTIFIER') {
                    if (candidateEntities && candidateEntities.length === 1) {
                        refs.push({ entity: candidateEntities[0], col: firstName, rawPrefix: null });
                    } else if (candidateEntities && parsedData && parsedData.tables) {
                        for (const cand of candidateEntities) {
                            const ent = parsedData.tables[cand];
                            if (ent && ent.columns && ent.columns.some(c => c.name.toLowerCase() === firstName)) {
                                refs.push({ entity: cand, col: firstName, rawPrefix: null });
                            }
                        }
                    }
                }
            }
        }

        return refs;
    }

    // Normalize a WHERE token slice by replacing table aliases with canonical table names for overlap comparison
    function normalizePredicate(whereToks, aliasMap) {
        if (!whereToks || whereToks.length === 0) return '';
        const nonComment = whereToks.filter(t => t.type !== 'COMMENT');
        const parts = [];
        for (let i = 0; i < nonComment.length; i++) {
            const t = nonComment[i];
            if (t.type === 'WHITESPACE') {
                if (parts.length > 0 && parts[parts.length - 1] !== ' ') parts.push(' ');
                continue;
            }
            if ((t.type === 'IDENTIFIER' || t.type === 'KEYWORD') &&
                i + 2 < nonComment.length && nonComment[i + 1].value === '.') {
                const pfx = cleanIdent(t);
                const resolved = (aliasMap && aliasMap[pfx]) || pfx;
                parts.push(resolved);
                continue;
            }
            parts.push((t.original || t.value).toLowerCase());
        }
        return parts.join('').trim().replace(/\s+/g, ' ');
    }

    function formatBlockLabel(blockKey) {
        return blockKey === 'main_query_output' ? 'Final Query' : `CTE '${blockKey}'`;
    }

    function levenshteinDistance(a, b) {
        if (a === b) return 0;
        if (!a.length) return b.length;
        if (!b.length) return a.length;
        const prev = new Array(b.length + 1);
        const curr = new Array(b.length + 1);
        for (let j = 0; j <= b.length; j++) prev[j] = j;
        for (let i = 1; i <= a.length; i++) {
            curr[0] = i;
            for (let j = 1; j <= b.length; j++) {
                const cost = a[i - 1] === b[j - 1] ? 0 : 1;
                curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
            }
            for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
        }
        return prev[b.length];
    }

    function buildMissingColSuggestion(missingCol, entityLabel, validColsSet) {
        if (!validColsSet || validColsSet.size === 0) {
            return `Verify column '${missingCol}' against ${entityLabel}.`;
        }
        const candidates = Array.from(validColsSet);
        let bestCol = null;
        let bestDist = Infinity;
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            const dist = levenshteinDistance(missingCol, c);
            if (dist < bestDist) {
                bestDist = dist;
                bestCol = c;
            }
        }
        const threshold = Math.max(2, Math.floor(missingCol.length * 0.38));
        if (bestCol && bestDist <= threshold) {
            return `Did you mean '${bestCol}'? Column '${missingCol}' is not defined on ${entityLabel}.`;
        }
        const substrHit = candidates.find(c => c.length >= 3 && (c.includes(missingCol) || missingCol.includes(c)));
        if (substrHit) {
            return `Did you mean '${substrHit}'? Column '${missingCol}' is not defined on ${entityLabel}.`;
        }
        const sample = candidates.slice(0, 6).join(', ');
        const suffix = candidates.length > 6 ? `, ... (+${candidates.length - 6} more)` : '';
        return `Available columns on ${entityLabel}: ${sample}${suffix}.`;
    }

    // Split a block's token stream into top-level SELECT arms (separated by UNION [ALL] / INTERSECT / EXCEPT)
    function splitBlockSelectArms(blockTokens) {
        const arms = [];
        let curr = [];
        let depth = 0;
        for (let i = 0; i < blockTokens.length; i++) {
            const t = blockTokens[i];
            if (t.type === 'PUNCTUATION' && t.value === '(') depth++;
            else if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) depth--;

            if (depth === 0 && t.type === 'KEYWORD' && ['UNION', 'INTERSECT', 'EXCEPT'].includes(t.value)) {
                if (curr.length > 0) {
                    arms.push(curr);
                    curr = [];
                }
                if (t.value === 'UNION') {
                    let k = i + 1;
                    while (k < blockTokens.length && (blockTokens[k].type === 'WHITESPACE' || blockTokens[k].type === 'COMMENT')) k++;
                    if (k < blockTokens.length && blockTokens[k].type === 'KEYWORD' && blockTokens[k].value === 'ALL') {
                        i = k;
                    }
                }
                continue;
            }
            if (depth === 0 && t.type === 'PUNCTUATION' && t.value === ';') {
                if (curr.length > 0) {
                    arms.push(curr);
                    curr = [];
                }
                continue;
            }
            curr.push(t);
        }
        if (curr.length > 0) arms.push(curr);
        return arms.filter(arm => {
            let d = 0;
            for (let k = 0; k < arm.length; k++) {
                if (arm[k].type === 'PUNCTUATION' && arm[k].value === '(') d++;
                else if (arm[k].type === 'PUNCTUATION' && arm[k].value === ')' && d > 0) d--;
                if (d === 0 && arm[k].type === 'KEYWORD' && arm[k].value === 'SELECT') return true;
                if (d === 0 && arm[k].type === 'KEYWORD' && ['UPDATE', 'DELETE', 'MERGE'].includes(arm[k].value)) return false;
            }
            return false;
        });
    }

    // Strip leading `alias =` or trailing `AS alias` / implicit alias from a SELECT item's non-whitespace tokens
    function stripSelectItemAliasTokens(nonWs) {
        if (!nonWs || nonWs.length === 0) return [];
        if (nonWs.length >= 3 && nonWs[1].type === 'OPERATOR' && nonWs[1].value === '=') {
            return nonWs.slice(2);
        }
        if (nonWs.length >= 3 && nonWs[nonWs.length - 2].type === 'KEYWORD' && nonWs[nonWs.length - 2].value === 'AS') {
            return nonWs.slice(0, nonWs.length - 2);
        }
        if (nonWs.length === 1) return nonWs;
        if (nonWs.length >= 3 && nonWs[nonWs.length - 2].value === '.') return nonWs;

        const lastTok = nonWs[nonWs.length - 1];
        const prevTok = nonWs[nonWs.length - 2];
        if (lastTok.type === 'IDENTIFIER' || lastTok.type === 'STRING') {
            const lastUp = (lastTok.value || '').toUpperCase();
            if (!['ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'END'].includes(lastUp)) {
                if (prevTok.value === ')' || prevTok.value === 'END' || prevTok.value === 'NULL' ||
                    prevTok.type === 'IDENTIFIER' || prevTok.type === 'NUMBER' || prevTok.type === 'STRING') {
                    return nonWs.slice(0, nonWs.length - 1);
                }
            }
        }
        return nonWs;
    }

    // Extract exact top-level FROM / JOIN / APPLY table & alias scope and ON predicate slices for one SELECT arm
    function extractArmSourceScope(armTokens, authoritativeCols, lineHelper) {
        const directAliasMap = {};
        const derivedColsMap = {};
        const opaqueAliases = new Set();
        const armEntities = [];
        const onSegments = [];
        const derivedSubqueries = [];
        let hasOpenSource = false;

        const CLAUSE_STOP = new Set([
            'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH',
            'UNION', 'INTERSECT', 'EXCEPT', 'OPTION', 'INTO', 'FOR', 'WINDOW', 'QUALIFY', 'PREWHERE'
        ]);
        const JOIN_MODIFIERS = new Set([
            'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'NATURAL', 'GLOBAL', 'ANY', 'ALL', 'ASOF', 'SEMI', 'ANTI'
        ]);
        const NON_ALIAS_KW = new Set([
            ...CLAUSE_STOP, ...JOIN_MODIFIERS, 'JOIN', 'APPLY', 'ON', 'USING', 'PIVOT', 'UNPIVOT',
            'SELECT', 'FROM', 'SET', 'WHEN', 'MATCHED', 'TABLESAMPLE', 'FINAL', 'SAMPLE', 'WITH'
        ]);

        const skipWs = (idx) => {
            while (idx < armTokens.length && (armTokens[idx].type === 'WHITESPACE' || armTokens[idx].type === 'COMMENT')) idx++;
            return idx;
        };

        const skipBalancedParens = (openIdx) => {
            let d = 1;
            let k = openIdx + 1;
            while (k < armTokens.length && d > 0) {
                if (armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === '(') d++;
                else if (armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === ')') d--;
                k++;
            }
            return k;
        };

        const readOptionalTableHints = (idx) => {
            let k = skipWs(idx);
            if (k < armTokens.length && armTokens[k].type === 'KEYWORD' && armTokens[k].value === 'FINAL') {
                k = skipWs(k + 1);
            }
            if (k < armTokens.length && armTokens[k].type === 'KEYWORD' && armTokens[k].value === 'WITH') {
                const nextP = skipWs(k + 1);
                if (nextP < armTokens.length && armTokens[nextP].type === 'PUNCTUATION' && armTokens[nextP].value === '(') {
                    return skipBalancedParens(nextP);
                }
            }
            return k;
        };

        const readSourceAliasAndPivot = (idx) => {
            let k = readOptionalTableHints(idx);
            k = skipWs(k);
            let hadAs = false;
            if (k < armTokens.length && armTokens[k].type === 'KEYWORD' && armTokens[k].value === 'AS') {
                hadAs = true;
                k = skipWs(k + 1);
            }
            let alias = null;
            const explicitCols = [];
            if (k < armTokens.length && (armTokens[k].type === 'IDENTIFIER' || (hadAs && armTokens[k].type === 'KEYWORD'))) {
                const candUp = (armTokens[k].value || '').toUpperCase();
                if (hadAs || !NON_ALIAS_KW.has(candUp)) {
                    alias = cleanIdent(armTokens[k]);
                    k = skipWs(k + 1);
                    if (k < armTokens.length && armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === '(') {
                        let cIdx = k + 1;
                        while (cIdx < armTokens.length) {
                            if (armTokens[cIdx].type === 'IDENTIFIER' || armTokens[cIdx].type === 'KEYWORD') {
                                explicitCols.push(cleanIdent(armTokens[cIdx]));
                            }
                            if (armTokens[cIdx].type === 'PUNCTUATION' && armTokens[cIdx].value === ')') {
                                cIdx++;
                                break;
                            }
                            cIdx++;
                        }
                        k = cIdx;
                    }
                    k = readOptionalTableHints(k);
                }
            }
            k = skipWs(k);
            let hasPivot = false;
            if (k < armTokens.length && armTokens[k].type === 'KEYWORD' && (armTokens[k].value === 'PIVOT' || armTokens[k].value === 'UNPIVOT')) {
                hasPivot = true;
                k = skipWs(k + 1);
                if (k < armTokens.length && armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === '(') {
                    k = skipBalancedParens(k);
                }
                const afterPvt = readSourceAliasAndPivot(k);
                return { alias: afterPvt.alias || alias, prevAlias: alias, explicitCols, hasPivot: true, endIdx: afterPvt.endIdx };
            }
            return { alias, prevAlias: null, explicitCols, hasPivot, endIdx: k };
        };

        const readSingleTableSource = (startIdx, isApply) => {
            let k = skipWs(startIdx);
            if (k >= armTokens.length) return k;

            // Derived subquery or parenthesized join group: ( ... ) [AS] alias
            if (armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === '(') {
                const closeAfter = skipBalancedParens(k);
                const innerToks = armTokens.slice(k + 1, closeAfter - 1);
                const aliasRes = readSourceAliasAndPivot(closeAfter);
                const effAlias = aliasRes.alias;

                const firstNonWs = innerToks.find(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
                const isSubSelect = !!(firstNonWs && firstNonWs.type === 'KEYWORD' && (firstNonWs.value === 'SELECT' || firstNonWs.value === 'WITH'));

                if (isSubSelect) {
                    derivedSubqueries.push(innerToks);
                    if (isApply || aliasRes.hasPivot) {
                        if (effAlias) opaqueAliases.add(effAlias);
                        if (aliasRes.prevAlias) opaqueAliases.add(aliasRes.prevAlias);
                        hasOpenSource = true;
                    } else if (aliasRes.explicitCols.length > 0 && effAlias) {
                        derivedColsMap[effAlias] = new Set(aliasRes.explicitCols);
                    } else {
                        const subArms = splitBlockSelectArms(innerToks);
                        if (subArms.length > 0 && effAlias) {
                            const analyzedSub = analyzeBlockTokens(subArms[0], 0, lineHelper);
                            const hasStarOrAnon = analyzedSub.selectItems.length === 0 ||
                                analyzedSub.selectItems.some(si => si.isStar || /^expr_\d+$/.test(si.colName));
                            if (!hasStarOrAnon) {
                                derivedColsMap[effAlias] = new Set(analyzedSub.selectItems.map(si => si.colName));
                            } else {
                                opaqueAliases.add(effAlias);
                                hasOpenSource = true;
                            }
                        } else {
                            if (effAlias) opaqueAliases.add(effAlias);
                            hasOpenSource = true;
                        }
                    }
                } else {
                    hasOpenSource = true;
                    if (effAlias) opaqueAliases.add(effAlias);
                }
                return aliasRes.endIdx;
            }

            // Dotted table/CTE/TVF name
            const parts = [];
            while (k < armTokens.length) {
                const tk = armTokens[k];
                if (tk.type === 'WHITESPACE' || tk.type === 'COMMENT') { k++; continue; }
                if (tk.type === 'IDENTIFIER' || (tk.type === 'KEYWORD' && !NON_ALIAS_KW.has(tk.value))) {
                    parts.push(cleanIdent(tk));
                    k++;
                    const dotCheck = skipWs(k);
                    if (dotCheck < armTokens.length && armTokens[dotCheck].value === '.') {
                        k = dotCheck + 1;
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }
            if (parts.length === 0) return k + 1;

            const tableName = parts[parts.length - 1];
            let afterName = skipWs(k);

            // Check TVF or XML .nodes() call: name(...)
            if (afterName < armTokens.length && armTokens[afterName].type === 'PUNCTUATION' && armTokens[afterName].value === '(') {
                afterName = skipBalancedParens(afterName);
                const tvfAlias = readSourceAliasAndPivot(afterName);
                opaqueAliases.add(tvfAlias.alias || tableName);
                if (tvfAlias.prevAlias) opaqueAliases.add(tvfAlias.prevAlias);
                hasOpenSource = true;
                return tvfAlias.endIdx;
            }

            const aliasRes = readSourceAliasAndPivot(afterName);
            const effAlias = aliasRes.alias || tableName;

            if (isApply || aliasRes.hasPivot) {
                opaqueAliases.add(effAlias);
                if (aliasRes.prevAlias) opaqueAliases.add(aliasRes.prevAlias);
                hasOpenSource = true;
            } else if (aliasRes.explicitCols.length > 0) {
                derivedColsMap[effAlias] = new Set(aliasRes.explicitCols);
            } else {
                directAliasMap[effAlias] = tableName;
                if (!aliasRes.alias) {
                    directAliasMap[tableName] = tableName;
                }
                if (!armEntities.includes(tableName)) {
                    armEntities.push(tableName);
                }
                if (!authoritativeCols[tableName]) {
                    hasOpenSource = true;
                }
            }
            return aliasRes.endIdx;
        };

        let depth = 0;
        let inFromClause = false;
        let i = 0;
        while (i < armTokens.length) {
            const t = armTokens[i];
            if (t.type === 'PUNCTUATION' && t.value === '(') { depth++; i++; continue; }
            if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) { depth--; i++; continue; }

            if (depth === 0 && inFromClause && t.type === 'PUNCTUATION' && t.value === ',') {
                let k = i + 1;
                while (k < armTokens.length) {
                    k = readSingleTableSource(k, false);
                    k = skipWs(k);
                    if (k < armTokens.length && armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === ',') {
                        k++;
                        continue;
                    }
                    break;
                }
                i = k;
                continue;
            }

            if (depth === 0 && t.type === 'KEYWORD') {
                if (CLAUSE_STOP.has(t.value)) break;

                if (t.value === 'FROM') {
                    inFromClause = true;
                    let k = i + 1;
                    while (k < armTokens.length) {
                        k = readSingleTableSource(k, false);
                        k = skipWs(k);
                        if (k < armTokens.length && armTokens[k].type === 'PUNCTUATION' && armTokens[k].value === ',') {
                            k++;
                            continue;
                        }
                        break;
                    }
                    i = k;
                    continue;
                }

                if (t.value === 'JOIN' || t.value === 'APPLY') {
                    const isApply = t.value === 'APPLY';
                    let k = readSingleTableSource(i + 1, isApply);
                    k = skipWs(k);
                    if (k < armTokens.length && armTokens[k].type === 'KEYWORD' && armTokens[k].value === 'ON') {
                        k++;
                        const onToks = [];
                        let onD = 0;
                        while (k < armTokens.length) {
                            const ot = armTokens[k];
                            if (ot.type === 'PUNCTUATION' && ot.value === '(') onD++;
                            else if (ot.type === 'PUNCTUATION' && ot.value === ')') {
                                if (onD === 0) break;
                                onD--;
                            }
                            if (onD === 0 && ot.type === 'PUNCTUATION' && ot.value === ',') {
                                break;
                            }
                            if (onD === 0 && ot.type === 'KEYWORD' &&
                                (CLAUSE_STOP.has(ot.value) || JOIN_MODIFIERS.has(ot.value) || ot.value === 'JOIN' || ot.value === 'APPLY')) {
                                break;
                            }
                            onToks.push(ot);
                            k++;
                        }
                        if (onToks.length > 0) onSegments.push(onToks);
                    }
                    i = k;
                    continue;
                }
            }
            i++;
        }

        const allAliases = new Set([
            ...Object.keys(directAliasMap),
            ...Object.keys(derivedColsMap),
            ...Array.from(opaqueAliases)
        ]);

        return {
            directAliasMap,
            derivedColsMap,
            opaqueAliases,
            allAliases,
            armEntities,
            onSegments,
            derivedSubqueries,
            hasOpenSource
        };
    }

    // Find line number of `FROM/JOIN <table>` inside a specific block
    function findTableLineInBlock(block, tableName, joinOnly) {
        if (!block || !block.tokens) return block ? block.startLine : 1;
        const toks = block.tokens;
        const target = tableName.toLowerCase();
        for (let i = 0; i < toks.length; i++) {
            const t = toks[i];
            if (t.type === 'KEYWORD' && (t.value === 'JOIN' || t.value === 'APPLY' || (!joinOnly && t.value === 'FROM'))) {
                let k = i + 1;
                while (k < toks.length && k < i + 10) {
                    if (toks[k].type === 'IDENTIFIER' || toks[k].type === 'KEYWORD') {
                        if (cleanIdent(toks[k]) === target) {
                            return t;
                        }
                    }
                    if (toks[k].type === 'KEYWORD' && ['ON', 'WHERE', 'JOIN', 'SELECT'].includes(toks[k].value)) break;
                    k++;
                }
            }
        }
        return null;
    }

    // =========================================================================
    // MAIN AUDIT ENTRY POINT
    // =========================================================================
    function auditSQL(sqlText, parsedData, ddlSchemas = {}) {
        const emptyResult = {
            findings: [],
            byCategory: { cte: [], scans: [], diamond: [], sarg: [], semantics: [] },
            byEntity: {},
            unusedCteCols: new Set(),
            deadCtes: new Set(),
            blocks: {}
        };
        if (!sqlText || !sqlText.trim() || !parsedData || !parsedData.tables) {
            return emptyResult;
        }

        if (/\b(?:CREATE\s+(?:EXTERNAL\s+|GLOBAL\s+|LOCAL\s+|TEMP(?:ORARY)?\s+)?TABLE|ALTER\s+TABLE)\b/i.test(sqlText)) {
            const inlineDDL = SQLMindMapParser.parseDDL(sqlText);
            ddlSchemas = Object.assign({}, inlineDDL, ddlSchemas || {});
        }

        // Clear any prior missing-column flags on parsedData entities before re-evaluating
        Object.values(parsedData.tables).forEach(ent => {
            if (ent && ent.columns) {
                ent.columns.forEach(c => {
                    c.isMissing = false;
                    c.missingFrom = null;
                });
            }
        });

        const located = locateQueryBlocks(sqlText);
        const { blocks, cteOrder, lineHelper } = located;
        const findings = [];

        const addFinding = (finding) => {
            findings.push(finding);
            if (finding.entities) {
                finding.entities.forEach(entKey => {
                    if (!emptyResult.byEntity[entKey]) emptyResult.byEntity[entKey] = [];
                    emptyResult.byEntity[entKey].push(finding);
                });
            }
        };

        // Helper: resolve block's direct dependencies
        const getBlockDeps = (blockKey) => {
            const ent = parsedData.tables[blockKey];
            if (ent && ent.dependencies && ent.dependencies.length > 0) return ent.dependencies;
            return parsedData.flows.filter(f => f.target === blockKey && f.source !== blockKey).map(f => f.source);
        };

        // ---------------------------------------------------------------------
        // 1. CATEGORY: CTE & UNUSED COLUMN PRUNING (Reverse Topological Analysis)
        // ---------------------------------------------------------------------
        const activeBlocks = new Set(['main_query_output']);
        // Also mark DML target tables (INSERT / UPDATE / MERGE) as root consumers
        Object.entries(parsedData.tables).forEach(([k, ent]) => {
            if (ent.type !== 'cte' && (ent.sql || parsedData.flows.some(f => f.target === k))) {
                activeBlocks.add(k);
            }
        });

        // Propagate block liveness backwards from active outputs
        let changedActive = true;
        while (changedActive) {
            changedActive = false;
            for (let fi = 0; fi < parsedData.flows.length; fi++) {
                const f = parsedData.flows[fi];
                if (activeBlocks.has(f.target) && !activeBlocks.has(f.source)) {
                    activeBlocks.add(f.source);
                    changedActive = true;
                }
            }
        }

        const deadCtes = new Set();
        cteOrder.forEach(cteName => {
            if (!activeBlocks.has(cteName)) {
                deadCtes.add(cteName);
                const blk = blocks[cteName];
                addFinding({
                    id: `cte-dead-${cteName}`,
                    category: CATEGORIES.CTE,
                    severity: 'high',
                    rule: 'Unreferenced CTE',
                    block: cteName,
                    line: blk ? blk.startLine : 1,
                    entities: [cteName],
                    message: `CTE '${cteName}' is never referenced by the final query or any active downstream block.`,
                    suggestion: `Remove or comment out CTE '${cteName}'.`
                });
            }
        });

        // Track consumed columns per CTE: cteName -> Set(colLower) (or '*' if star-consumed)
        const consumedCols = {};
        cteOrder.forEach(c => { consumedCols[c] = new Set(); });

        // Process blocks in reverse order: main_query_output first, then CTEs from last to first
        const reverseBlockKeys = ['main_query_output', ...cteOrder.slice().reverse()];

        reverseBlockKeys.forEach(bKey => {
            if (deadCtes.has(bKey)) return;
            const blk = blocks[bKey];
            const ent = parsedData.tables[bKey];
            if (!blk || !ent) return;

            const aliasMap = ent.aliasMap || parsedData.aliasMap || {};
            const deps = getBlockDeps(bKey);
            const isCte = ent.type === 'cte';

            // 1a. Non-SELECT clauses (FROM/ON, WHERE, GROUP BY, HAVING, ORDER BY) ALWAYS keep referenced upstream columns alive
            const nonSelectToks = [
                ...blk.clauses.from,
                ...blk.clauses.where,
                ...blk.clauses.groupBy,
                ...blk.clauses.having,
                ...blk.clauses.orderBy
            ];
            const clauseRefs = extractColumnRefsFromTokens(nonSelectToks, aliasMap, deps, parsedData);
            clauseRefs.forEach(r => {
                if (consumedCols[r.entity]) {
                    consumedCols[r.entity].add(r.col);
                }
            });

            // Also check parsed joins owned by bKey
            parsedData.joins.filter(j => j.blockOwner === bKey).forEach(j => {
                const pairs = SQLMindMapParser.parseJoinConditionPairs(j.condition);
                pairs.forEach(p => {
                    const t1 = aliasMap[p.leftAlias] || p.leftAlias;
                    const t2 = aliasMap[p.rightAlias] || p.rightAlias;
                    if (consumedCols[t1]) consumedCols[t1].add(p.leftCol);
                    if (consumedCols[t2]) consumedCols[t2].add(p.rightCol);
                });
            });

            // 1b. SELECT items: for main_query_output all SELECT items are live; for a CTE only SELECT items consumed downstream (or '*') are live!
            const cteStarConsumed = isCte && consumedCols[bKey] && consumedCols[bKey].has('*');
            blk.selectItems.forEach(si => {
                const isItemLive = !isCte || cteStarConsumed || (consumedCols[bKey] && consumedCols[bKey].has(si.colName));
                if (!isItemLive) return;

                if (si.isStar) {
                    const starStr = si.tokens.map(t => t.value).join('');
                    const pfxMatch = starStr.match(/^([a-zA-Z0-9_#@$]+)\.\*$/);
                    if (pfxMatch) {
                        const target = aliasMap[pfxMatch[1].toLowerCase()] || pfxMatch[1].toLowerCase();
                        if (consumedCols[target]) consumedCols[target].add('*');
                    } else {
                        deps.forEach(d => {
                            if (consumedCols[d]) consumedCols[d].add('*');
                        });
                    }
                    return;
                }

                // Skip leading `alias =` tokens if T-SQL equals alias
                let exprToks = si.tokens;
                if (exprToks.length >= 3 && exprToks[1].type === 'OPERATOR' && exprToks[1].value === '=') {
                    exprToks = exprToks.slice(2);
                } else if (exprToks.length >= 2 && exprToks[exprToks.length - 2].type === 'KEYWORD' && exprToks[exprToks.length - 2].value === 'AS') {
                    exprToks = exprToks.slice(0, exprToks.length - 2);
                }

                const itemRefs = extractColumnRefsFromTokens(exprToks, aliasMap, deps, parsedData);
                itemRefs.forEach(r => {
                    if (consumedCols[r.entity]) {
                        consumedCols[r.entity].add(r.col);
                    }
                });
            });
        });

        const unusedCteCols = new Set(); // `cteName.colName`
        cteOrder.forEach(cteName => {
            if (deadCtes.has(cteName)) return;
            const blk = blocks[cteName];
            if (!blk) return;
            const usedSet = consumedCols[cteName] || new Set();
            if (usedSet.has('*')) return;

            blk.selectItems.forEach(si => {
                if (si.isStar) return;
                if (!usedSet.has(si.colName)) {
                    unusedCteCols.add(`${cteName}.${si.colName}`);
                    addFinding({
                        id: `cte-col-${cteName}-${si.colName}-${si.index}`,
                        category: CATEGORIES.CTE,
                        severity: 'medium',
                        rule: 'Unused CTE Column',
                        block: cteName,
                        line: si.startLine,
                        entities: [cteName],
                        selectItem: si,
                        message: `Column '${si.colName}' in CTE '${cteName}' is never referenced downstream.`,
                        suggestion: `Prune '${si.colName}' from CTE '${cteName}' SELECT list to reduce memory/spool width.`
                    });
                }
            });
        });

        // ---------------------------------------------------------------------
        // 2. CATEGORY: DUPLICATE SCANS & REDUNDANT JOINS
        // ---------------------------------------------------------------------
        // 2A. Duplicate Base Table Scans across active blocks
        const baseScanners = {}; // baseTable -> [{ block, normWhere }]
        Object.keys(blocks).forEach(bKey => {
            if (deadCtes.has(bKey)) return;
            const blk = blocks[bKey];
            const ent = parsedData.tables[bKey];
            const aliasMap = (ent && ent.aliasMap) || parsedData.aliasMap || {};
            const deps = getBlockDeps(bKey);

            deps.forEach(dep => {
                const depEnt = parsedData.tables[dep];
                if (depEnt && depEnt.type === 'table') {
                    if (!baseScanners[dep]) baseScanners[dep] = [];
                    baseScanners[dep].push({
                        block: bKey,
                        normWhere: normalizePredicate(blk.clauses.where, aliasMap),
                        hasGroupBy: blk.clauses.groupBy.length > 0
                    });
                }
            });
        });

        Object.entries(baseScanners).forEach(([baseTbl, scanners]) => {
            if (scanners.length < 2) return;

            // Check if any two CTE scanners share overlapping non-empty WHERE predicates
            let overlapNote = '';
            let severity = 'medium';
            for (let a = 0; a < scanners.length; a++) {
                for (let b = a + 1; b < scanners.length; b++) {
                    const wA = scanners[a].normWhere;
                    const wB = scanners[b].normWhere;
                    if (wA && wB && (wA === wB || wB.includes(wA) || wA.includes(wB))) {
                        severity = 'high';
                        overlapNote = ` (${formatBlockLabel(scanners[b].block)} repeats filter predicates from ${formatBlockLabel(scanners[a].block)})`;
                        break;
                    }
                }
                if (overlapNote) break;
            }

            const blockListStr = scanners.map(s => formatBlockLabel(s.block)).join(', ');
            const secondScanner = scanners[1];
            const secondBlk = blocks[secondScanner.block];
            const tokHit = findTableLineInBlock(secondBlk, baseTbl, false);
            const lineNum = tokHit ? lineHelper.lineAt(tokHit.start) : (secondBlk ? secondBlk.startLine : 1);

            addFinding({
                id: `scan-dup-${baseTbl}`,
                category: CATEGORIES.SCANS,
                severity: severity,
                rule: 'Duplicate Base Table Scan',
                block: secondScanner.block,
                line: lineNum,
                entities: [baseTbl, ...scanners.map(s => s.block)],
                scanners: scanners.map(s => s.block),
                table: baseTbl,
                message: `Base table '${baseTbl}' is scanned across ${scanners.length} query blocks: ${blockListStr}${overlapNote}.`,
                suggestion: `Consolidate shared base scans/filters on '${baseTbl}' into a single upstream staging CTE.`
            });
        });

        // 2B. Redundant Joins (Unused LEFT JOINs, 0-Column Joins, & Join-Key-Only Lookups)
        parsedData.joins.forEach((j, jIdx) => {
            if (!j.blockOwner || deadCtes.has(j.blockOwner)) return;
            if (j.joinType === 'COMMA JOIN') return;

            const blk = blocks[j.blockOwner];
            const ownerEnt = parsedData.tables[j.blockOwner];
            if (!blk || !ownerEnt) return;

            const aliasMap = ownerEnt.aliasMap || parsedData.aliasMap || {};
            const deps = getBlockDeps(j.blockOwner);
            const joinedTable = j.target;
            if (!joinedTable || joinedTable === j.source) return;

            // Collect all references to joinedTable in SELECT, WHERE, GROUP BY, HAVING, ORDER BY
            const selectToks = blk.clauses.select;
            const filterGroupSortToks = [
                ...blk.clauses.where,
                ...blk.clauses.groupBy,
                ...blk.clauses.having,
                ...blk.clauses.orderBy
            ];
            const hasStarSelect = blk.selectItems.some(si => si.isStar);
            if (hasStarSelect) return;

            const selectRefs = extractColumnRefsFromTokens(selectToks, aliasMap, deps, parsedData)
                .filter(r => r.entity === joinedTable);
            const otherClauseRefs = extractColumnRefsFromTokens(filterGroupSortToks, aliasMap, deps, parsedData)
                .filter(r => r.entity === joinedTable);
            const whereRefs = extractColumnRefsFromTokens(blk.clauses.where, aliasMap, deps, parsedData)
                .filter(r => r.entity === joinedTable);

            // Check if any OTHER join in the same block depends on joinedTable
            let usedInOtherJoin = false;
            parsedData.joins.forEach((otherJ, otherIdx) => {
                if (otherIdx === jIdx || otherJ.blockOwner !== j.blockOwner) return;
                if (otherJ.source === joinedTable || otherJ.target === joinedTable) {
                    usedInOtherJoin = true;
                }
            });

            if (usedInOtherJoin) return;

            const condPairs = SQLMindMapParser.parseJoinConditionPairs(j.condition);
            const joinColsOnTarget = new Set();
            condPairs.forEach(cp => {
                if ((aliasMap[cp.leftAlias] || cp.leftAlias) === joinedTable) joinColsOnTarget.add(cp.leftCol);
                if ((aliasMap[cp.rightAlias] || cp.rightAlias) === joinedTable) joinColsOnTarget.add(cp.rightCol);
            });

            const tokHit = findTableLineInBlock(blk, joinedTable, true);
            const lineNum = tokHit ? lineHelper.lineAt(tokHit.start) : blk.startLine;
            const isLeftJoin = /\bLEFT\b/i.test(j.joinType);

            if (selectRefs.length === 0 && otherClauseRefs.length === 0) {
                addFinding({
                    id: `join-unused-${j.blockOwner}-${joinedTable}-${jIdx}`,
                    category: CATEGORIES.SCANS,
                    severity: isLeftJoin ? 'high' : 'medium',
                    rule: isLeftJoin ? 'Unused LEFT JOIN' : 'Unprojected JOIN',
                    block: j.blockOwner,
                    line: lineNum,
                    entities: [joinedTable, j.blockOwner],
                    table: joinedTable,
                    message: `${j.joinType} to '${joinedTable}' in ${formatBlockLabel(j.blockOwner)} contributes zero columns to SELECT, WHERE, GROUP BY, or downstream joins.`,
                    suggestion: isLeftJoin ?
                        `Remove the unused LEFT JOIN to '${joinedTable}' (if non-unique on join key, keeping it can also duplicate rows).` :
                        `Remove '${joinedTable}' if FK integrity guarantees matching rows, or rewrite as WHERE EXISTS (...) if intended solely as a filter.`
                });
            } else if (whereRefs.length === 0 && joinColsOnTarget.size > 0) {
                // Check Join-Key-Only Redundancy: every referenced column on joinedTable is just the equijoin key!
                const allRefs = [...selectRefs, ...otherClauseRefs];
                const onlyUsesJoinKeys = allRefs.length > 0 && allRefs.every(r => joinColsOnTarget.has(r.col));
                if (onlyUsesJoinKeys) {
                    const keyNames = Array.from(joinColsOnTarget).join(', ');
                    addFinding({
                        id: `join-keyonly-${j.blockOwner}-${joinedTable}-${jIdx}`,
                        category: CATEGORIES.SCANS,
                        severity: 'medium',
                        rule: 'Join-Key-Only Redundant Join',
                        block: j.blockOwner,
                        line: lineNum,
                        entities: [joinedTable, j.blockOwner],
                        table: joinedTable,
                        message: `${j.joinType} to '${joinedTable}' in ${formatBlockLabel(j.blockOwner)} only references join key '${keyNames}', which is already present on '${j.source}'.`,
                        suggestion: `Read '${keyNames}' from '${j.source}' directly and eliminate the join to '${joinedTable}'.`
                    });
                }
            }
        });

        // ---------------------------------------------------------------------
        // 3. CATEGORY: DIAMOND JOINS & AGGREGATE-THEN-REJOIN
        // ---------------------------------------------------------------------
        const getTransitiveBaseInfo = (entityKey, visited = new Set()) => {
            if (visited.has(entityKey)) return {};
            visited.add(entityKey);

            const ent = parsedData.tables[entityKey];
            if (!ent) return {};
            const blk = blocks[entityKey];
            const selfGrouped = !!(blk && (blk.clauses.groupBy.length > 0 || blk.clauses.hasDistinct));

            if (ent.type === 'table') {
                return { [entityKey]: { aggregated: false } };
            }

            const map = {};
            const upKeys = getBlockDeps(entityKey);
            upKeys.forEach(up => {
                const sub = getTransitiveBaseInfo(up, new Set(visited));
                Object.entries(sub).forEach(([baseTbl, info]) => {
                    const agg = info.aggregated || selfGrouped;
                    if (!map[baseTbl]) {
                        map[baseTbl] = { aggregated: agg };
                    } else {
                        // If at least one path is unaggregated, record unaggregated availability
                        map[baseTbl].aggregated = map[baseTbl].aggregated && agg;
                    }
                });
            });
            return map;
        };

        Object.keys(blocks).forEach(bKey => {
            if (deadCtes.has(bKey)) return;
            const blk = blocks[bKey];
            const deps = getBlockDeps(bKey);
            const upstreamCTEs = deps.filter(d => parsedData.tables[d] && parsedData.tables[d].type === 'cte');
            if (upstreamCTEs.length === 0) return;

            // Map baseTable -> [{ cte, aggregated, joinTypeInBlock }]
            const reachableViaCTE = {};
            upstreamCTEs.forEach(cteKey => {
                const cteJoin = parsedData.joins.find(j => j.blockOwner === bKey && j.target === cteKey);
                const isLeftJoinedCTE = cteJoin && /\bLEFT\b/i.test(cteJoin.joinType);
                const baseInfo = getTransitiveBaseInfo(cteKey);
                Object.entries(baseInfo).forEach(([bt, info]) => {
                    if (!reachableViaCTE[bt]) reachableViaCTE[bt] = [];
                    reachableViaCTE[bt].push({ cte: cteKey, aggregated: info.aggregated, isLeftJoinedCTE });
                });
            });

            // Check explicit JOINs to base tables in this block
            const blockJoins = parsedData.joins.filter(j => j.blockOwner === bKey);
            const flaggedInBlock = new Set();

            blockJoins.forEach(j => {
                const candidateBase = j.target;
                const candEnt = parsedData.tables[candidateBase];
                if (!candEnt || candEnt.type !== 'table' || flaggedInBlock.has(candidateBase)) return;
                const viaList = reachableViaCTE[candidateBase];
                if (!viaList || viaList.length === 0) return;

                // Avoid false positive when base table is only inside a filtered LEFT JOIN CTE and base table is driving anchor
                const nonLeftVia = viaList.filter(v => !v.isLeftJoinedCTE);
                if (nonLeftVia.length === 0) return;

                flaggedInBlock.add(candidateBase);
                const tokHit = findTableLineInBlock(blk, candidateBase, true);
                const lineNum = tokHit ? lineHelper.lineAt(tokHit.start) : blk.startLine;
                const allAggregated = nonLeftVia.every(v => v.aggregated);
                const cteNames = nonLeftVia.map(v => v.cte).join(', ');

                if (allAggregated) {
                    addFinding({
                        id: `diamond-agg-${bKey}-${candidateBase}`,
                        category: CATEGORIES.DIAMOND,
                        severity: 'medium',
                        rule: 'Aggregate-Then-Rejoin',
                        block: bKey,
                        line: lineNum,
                        entities: [candidateBase, bKey, ...nonLeftVia.map(v => v.cte)],
                        table: candidateBase,
                        message: `'${candidateBase}' is aggregated in CTE (${cteNames}) and re-joined at detail grain in ${formatBlockLabel(bKey)}.`,
                        suggestion: `Consider window functions (SUM/COUNT/AVG OVER PARTITION BY) to compute aggregates in a single pass without re-joining '${candidateBase}'.`
                    });
                } else {
                    addFinding({
                        id: `diamond-loop-${bKey}-${candidateBase}`,
                        category: CATEGORIES.DIAMOND,
                        severity: 'high',
                        rule: 'Diamond / Loop Re-Join',
                        block: bKey,
                        line: lineNum,
                        entities: [candidateBase, bKey, ...nonLeftVia.map(v => v.cte)],
                        table: candidateBase,
                        message: `'${candidateBase}' is joined directly in ${formatBlockLabel(bKey)} despite already being joined upstream via CTE (${cteNames}).`,
                        suggestion: `Project any needed '${candidateBase}' columns through (${cteNames}) and remove the cyclic re-join to '${candidateBase}'.`
                    });
                }
            });
        });

        // ---------------------------------------------------------------------
        // 4. CATEGORY: SARGABILITY (Index-Seek Blockers in WHERE & JOIN ON)
        // ---------------------------------------------------------------------
        const SARG_BREAKING_FUNCS = new Set([
            'YEAR', 'MONTH', 'DAY', 'DATEPART', 'DATENAME', 'DATEDIFF', 'DATEDIFF_BIG', 'DATETRUNC',
            'CAST', 'CONVERT', 'TRY_CAST', 'TRY_CONVERT', 'ISNULL', 'COALESCE', 'NULLIF',
            'LOWER', 'UPPER', 'LTRIM', 'RTRIM', 'TRIM', 'LEFT', 'RIGHT', 'SUBSTRING',
            'ABS', 'ROUND', 'FLOOR', 'CEILING', 'FORMAT'
        ]);

        Object.keys(blocks).forEach(bKey => {
            if (deadCtes.has(bKey)) return;
            const blk = blocks[bKey];
            const ent = parsedData.tables[bKey];
            const aliasMap = (ent && ent.aliasMap) || parsedData.aliasMap || {};
            const deps = getBlockDeps(bKey);

            // Inspect WHERE tokens (and ON tokens inside FROM)
            const predicateSlices = [
                { label: 'WHERE', toks: blk.clauses.where },
                { label: 'JOIN ON', toks: blk.clauses.from }
            ];

            predicateSlices.forEach(slice => {
                const nonWs = slice.toks.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
                for (let i = 0; i < nonWs.length; i++) {
                    const tk = nonWs[i];

                    // 4A. Function wrapping a column in a comparison: FUNC(... col ...) = / < / > / BETWEEN / IN
                    if ((tk.type === 'IDENTIFIER' || tk.type === 'KEYWORD') &&
                        SARG_BREAKING_FUNCS.has(tk.value.toUpperCase()) &&
                        i + 1 < nonWs.length && nonWs[i + 1].value === '(') {
                        const fnName = tk.value.toUpperCase();
                        let d = 1;
                        let endP = i + 2;
                        const innerToks = [];
                        while (endP < nonWs.length && d > 0) {
                            if (nonWs[endP].value === '(') d++;
                            if (nonWs[endP].value === ')') {
                                d--;
                                if (d === 0) break;
                            }
                            innerToks.push(nonWs[endP]);
                            endP++;
                        }
                        const afterParen = nonWs[endP + 1];
                        const isCompared = afterParen && (
                            ['=', '<>', '!=', '<', '>', '<=', '>='].includes(afterParen.value) ||
                            (afterParen.type === 'KEYWORD' && ['IN', 'BETWEEN', 'LIKE'].includes(afterParen.value))
                        );
                        // Also check if comparison operator was right BEFORE the function: `const = FUNC(col)`
                        const beforeFn = i > 0 ? nonWs[i - 1] : null;
                        const isRhsCompared = beforeFn && ['=', '<>', '!=', '<', '>', '<=', '>='].includes(beforeFn.value);

                        if (isCompared || isRhsCompared) {
                            const colRefs = extractColumnRefsFromTokens(innerToks, aliasMap, deps, parsedData);
                            if (colRefs.length > 0) {
                                const firstRef = colRefs[0];
                                const lineNum = lineHelper.lineAt(tk.start);
                                addFinding({
                                    id: `sarg-fn-${bKey}-${fnName}-${tk.start}`,
                                    category: CATEGORIES.SARG,
                                    severity: 'medium',
                                    rule: `Non-SARGable ${fnName}() on Column`,
                                    block: bKey,
                                    line: lineNum,
                                    entities: [firstRef.entity, bKey].filter(Boolean),
                                    message: `${fnName}() wraps column '${firstRef.col}' in ${formatBlockLabel(bKey)} (${slice.label}), preventing B-tree index seeks.`,
                                    suggestion: ['YEAR', 'MONTH', 'DAY', 'DATEPART', 'DATEDIFF', 'CAST', 'CONVERT'].includes(fnName) ?
                                        `Rewrite as a direct range predicate on '${firstRef.col}' (e.g. ${firstRef.col} >= @start AND ${firstRef.col} < @end).` :
                                        `Avoid wrapping '${firstRef.col}' in ${fnName}() on the filtered side, or create a persisted computed column index.`
                                });
                                i = endP;
                                continue;
                            }
                        }
                    }

                    // 4B. Leading wildcard LIKE '%...'
                    if (tk.type === 'KEYWORD' && tk.value === 'LIKE' && i + 1 < nonWs.length && nonWs[i + 1].type === 'STRING') {
                        const rawStr = nonWs[i + 1].value.replace(/^[Nn]/, '').replace(/^'|'$/g, '');
                        if (rawStr.startsWith('%') || rawStr.startsWith('_')) {
                            const lineNum = lineHelper.lineAt(tk.start);
                            addFinding({
                                id: `sarg-like-${bKey}-${tk.start}`,
                                category: CATEGORIES.SARG,
                                severity: 'medium',
                                rule: 'Leading Wildcard LIKE',
                                block: bKey,
                                line: lineNum,
                                entities: [bKey],
                                message: `Leading wildcard pattern '${rawStr}' in ${formatBlockLabel(bKey)} forces a full index or table scan.`,
                                suggestion: `Use a trailing wildcard ('prefix%') when possible, or consider Full-Text Search / trigram indexing.`
                            });
                        }
                    }

                    // 4C. Column arithmetic on left of comparison: `a.col * 1.1 > 100`
                    if (['+', '-', '*', '/'].includes(tk.value) && i >= 1 && i + 2 < nonWs.length) {
                        const nextOp = nonWs[i + 2];
                        if (nonWs[i + 1].type === 'NUMBER' && nextOp && ['=', '<>', '!=', '<', '>', '<=', '>='].includes(nextOp.value)) {
                            // Check preceding column ref
                            const startSlice = Math.max(0, i - 3);
                            const lhsRefs = extractColumnRefsFromTokens(nonWs.slice(startSlice, i), aliasMap, deps, parsedData);
                            if (lhsRefs.length > 0) {
                                const colRef = lhsRefs[lhsRefs.length - 1];
                                addFinding({
                                    id: `sarg-arith-${bKey}-${tk.start}`,
                                    category: CATEGORIES.SARG,
                                    severity: 'low',
                                    rule: 'Column Arithmetic in Predicate',
                                    block: bKey,
                                    line: lineHelper.lineAt(tk.start),
                                    entities: [colRef.entity, bKey].filter(Boolean),
                                    message: `Arithmetic expression on '${colRef.col}' before '${nextOp.value}' in ${formatBlockLabel(bKey)} blocks index seeks.`,
                                    suggestion: `Move constant arithmetic to the right-hand side of '${nextOp.value}' so '${colRef.col}' stands alone.`
                                });
                            }
                        }
                    }
                }
            });
        });

        // ---------------------------------------------------------------------
        // 5. CATEGORY: SQL SEMANTICS, SET & SCHEMA ANTI-PATTERNS
        // ---------------------------------------------------------------------
        Object.keys(blocks).forEach(bKey => {
            if (deadCtes.has(bKey)) return;
            const blk = blocks[bKey];
            const ent = parsedData.tables[bKey];
            const aliasMap = (ent && ent.aliasMap) || parsedData.aliasMap || {};

            // 5A. LEFT JOIN nullified by strict WHERE predicate (Implicit INNER JOIN conversion!)
            const leftJoinedTables = new Set(
                parsedData.joins
                    .filter(j => j.blockOwner === bKey && /\bLEFT\b/i.test(j.joinType))
                    .map(j => j.target)
            );

            if (leftJoinedTables.size > 0 && blk.clauses.where.length > 0) {
                const wNonWs = blk.clauses.where.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
                const hasTopLevelOr = wNonWs.some(t => t.type === 'KEYWORD' && t.value === 'OR');
                const nullifiedChecked = new Set();
                let wDepth = 0;
                let subqDepth = -1;

                for (let i = 0; i < wNonWs.length; i++) {
                    if (wNonWs[i].value === '(') {
                        wDepth++;
                        if (subqDepth === -1 && i + 1 < wNonWs.length && wNonWs[i + 1].type === 'KEYWORD' && wNonWs[i + 1].value === 'SELECT') {
                            subqDepth = wDepth;
                        }
                        continue;
                    }
                    if (wNonWs[i].value === ')') {
                        if (wDepth === subqDepth) subqDepth = -1;
                        if (wDepth > 0) wDepth--;
                        continue;
                    }
                    if (subqDepth !== -1 || i + 3 >= wNonWs.length) continue;

                    if ((wNonWs[i].type === 'IDENTIFIER' || wNonWs[i].type === 'KEYWORD') &&
                        wNonWs[i + 1].value === '.' &&
                        (wNonWs[i + 2].type === 'IDENTIFIER' || wNonWs[i + 2].type === 'KEYWORD')) {
                        const pfx = cleanIdent(wNonWs[i]);
                        const col = cleanIdent(wNonWs[i + 2]);
                        const resolvedTbl = aliasMap[pfx] || pfx;

                        if (leftJoinedTables.has(resolvedTbl) && !nullifiedChecked.has(resolvedTbl) && !hasTopLevelOr) {
                            const opTok = wNonWs[i + 3];
                            const isNullSafe = opTok && opTok.type === 'KEYWORD' && opTok.value === 'IS';
                            const isStrictOp = opTok && (
                                ['=', '<>', '!=', '<', '>', '<=', '>='].includes(opTok.value) ||
                                (opTok.type === 'KEYWORD' && ['IN', 'BETWEEN', 'LIKE'].includes(opTok.value))
                            );
                            if (isStrictOp && !isNullSafe) {
                                nullifiedChecked.add(resolvedTbl);
                                addFinding({
                                    id: `sem-leftwhere-${bKey}-${resolvedTbl}`,
                                    category: CATEGORIES.SEMANTICS,
                                    severity: 'high',
                                    rule: 'LEFT JOIN Nullified by WHERE',
                                    block: bKey,
                                    line: lineHelper.lineAt(wNonWs[i].start),
                                    entities: [resolvedTbl, bKey],
                                    message: `WHERE filter on '${pfx}.${col}' in ${formatBlockLabel(bKey)} eliminates NULL-extended rows from LEFT JOIN '${resolvedTbl}', silently converting it into an INNER JOIN.`,
                                    suggestion: `Move '${pfx}.${col} ...' into the LEFT JOIN ... ON clause to preserve unmatched rows, or change LEFT JOIN to INNER JOIN explicitly.`
                                });
                            }
                        }
                    }
                }
            }

            // 5B. SELECT * / alias.* projection
            blk.selectItems.forEach(si => {
                if (si.isStar) {
                    addFinding({
                        id: `sem-star-${bKey}-${si.index}`,
                        category: CATEGORIES.SEMANTICS,
                        severity: blk.type === 'cte' ? 'medium' : 'low',
                        rule: 'SELECT * Wildcard Projection',
                        block: bKey,
                        line: si.startLine,
                        entities: [bKey],
                        message: `Wildcard projection ('SELECT *') in ${formatBlockLabel(bKey)} fetches all underlying columns, preventing narrow covering index seeks.`,
                        suggestion: `Explicitly list only required columns in ${formatBlockLabel(bKey)}.`
                    });
                }
            });

            // 5C. UNION without ALL
            if (blk.clauses.hasUnionNoAll) {
                blk.clauses.unionNoAllLines.forEach((ln, idx) => {
                    addFinding({
                        id: `sem-union-${bKey}-${idx}`,
                        category: CATEGORIES.SEMANTICS,
                        severity: 'medium',
                        rule: 'UNION Without ALL',
                        block: bKey,
                        line: ln,
                        entities: [bKey],
                        message: `'UNION' in ${formatBlockLabel(bKey)} forces a full Distinct Sort / Hash Aggregate across all output columns.`,
                        suggestion: `Use 'UNION ALL' unless duplicate elimination across branches is strictly required.`
                    });
                });
            }

            // 5D. NOT IN (SELECT ...) null-trap
            const wNonWs = blk.clauses.where.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
            for (let i = 0; i + 3 < wNonWs.length; i++) {
                if (wNonWs[i].type === 'KEYWORD' && wNonWs[i].value === 'NOT' &&
                    wNonWs[i + 1].type === 'KEYWORD' && wNonWs[i + 1].value === 'IN' &&
                    wNonWs[i + 2].value === '(' &&
                    wNonWs[i + 3].type === 'KEYWORD' && wNonWs[i + 3].value === 'SELECT') {
                    addFinding({
                        id: `sem-notin-${bKey}-${wNonWs[i].start}`,
                        category: CATEGORIES.SEMANTICS,
                        severity: 'high',
                        rule: 'NOT IN (SELECT ...) Null Trap',
                        block: bKey,
                        line: lineHelper.lineAt(wNonWs[i].start),
                        entities: [bKey],
                        message: `'NOT IN (SELECT ...)' in ${formatBlockLabel(bKey)} returns zero rows if the subquery ever produces a NULL value.`,
                        suggestion: `Rewrite using 'WHERE NOT EXISTS (SELECT 1 FROM ...)' for NULL-safe semantics and better anti-semi-join plans.`
                    });
                }
            }

            // 5E. Invalid T-SQL ORDER BY inside CTE without TOP / OFFSET
            if (blk.type === 'cte' && blk.clauses.orderBy.length > 0 && !blk.clauses.hasTopOrOffset) {
                const firstOrdTok = blk.clauses.orderBy.find(t => t.type !== 'WHITESPACE') || blk.clauses.orderBy[0];
                addFinding({
                    id: `sem-cte-orderby-${bKey}`,
                    category: CATEGORIES.SEMANTICS,
                    severity: 'high',
                    rule: 'Invalid ORDER BY in CTE',
                    block: bKey,
                    line: firstOrdTok ? lineHelper.lineAt(firstOrdTok.start) : blk.endLine,
                    entities: [bKey],
                    message: `CTE '${bKey}' contains an ORDER BY clause without TOP or OFFSET, which fails compilation in T-SQL (Msg 1033).`,
                    suggestion: `Move ORDER BY to the outer SELECT query, or add TOP / OFFSET FETCH if row limiting is intended.`
                });
            }
        });

        // Resolve concrete SQL data type for an entity column, tracing upstream through CTEs and UNIONs
        const GENERIC_COL_TYPES = new Set(['COL', 'EXPR', 'CALC', 'COMPUTED', '*']);
        const resolveColumnDDLType = (entityKey, colName, visited = new Set()) => {
            if (!entityKey || !colName) return null;
            const visitKey = `${entityKey}.${colName}`;
            if (visited.has(visitKey)) return null;
            visited.add(visitKey);

            const ddlTbl = ddlSchemas && ddlSchemas[entityKey];
            if (ddlTbl && ddlTbl.columns) {
                const dc = ddlTbl.columns.find(c => c.name.toLowerCase() === colName);
                if (dc && dc.type && !GENERIC_COL_TYPES.has(dc.type.toUpperCase())) return dc.type;
            }

            const pTbl = parsedData.tables && parsedData.tables[entityKey];
            if (!pTbl || !pTbl.columns) return null;
            const pc = pTbl.columns.find(c => c.name.toLowerCase() === colName);
            if (!pc) return null;
            if (pc.type && !GENERIC_COL_TYPES.has(pc.type.toUpperCase())) return pc.type;

            if (pc.srcTable && pc.srcCol) {
                const resolved = resolveColumnDDLType(pc.srcTable, pc.srcCol.toLowerCase(), new Set(visited));
                if (resolved) return resolved;
            }
            if (pc.srcTables && pc.srcTables.length > 0) {
                const lookupCol = (pc.srcCol || colName).toLowerCase();
                for (let si = 0; si < pc.srcTables.length; si++) {
                    const resolved = resolveColumnDDLType(pc.srcTables[si], lookupCol, new Set(visited));
                    if (resolved) return resolved;
                }
            }
            if (pc.unionSources && pc.unionSources.length > 0) {
                const entAliases = pTbl.aliasMap || parsedData.aliasMap || {};
                for (let ui = 0; ui < pc.unionSources.length; ui++) {
                    const us = pc.unionSources[ui];
                    const upTbl = us.srcTable || (us.tblPrefix ? (entAliases[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase()) : null);
                    const upCol = (us.srcCol || colName).toLowerCase();
                    if (upTbl) {
                        const resolved = resolveColumnDDLType(upTbl, upCol, new Set(visited));
                        if (resolved) return resolved;
                    }
                }
            }
            const upDeps = getBlockDeps(entityKey);
            for (let di = 0; di < upDeps.length; di++) {
                const resolved = resolveColumnDDLType(upDeps[di], (pc.srcCol || colName).toLowerCase(), new Set(visited));
                if (resolved) return resolved;
            }
            return null;
        };

        // 5F. Comma Joins & Join Key Data Type Mismatch (CONVERT_IMPLICIT)
        parsedData.joins.forEach((j, jIdx) => {
            if (!j.blockOwner || deadCtes.has(j.blockOwner)) return;
            const blk = blocks[j.blockOwner];

            if (j.joinType === 'COMMA JOIN') {
                const tokHit = findTableLineInBlock(blk, j.target, false);
                addFinding({
                    id: `sem-commajoin-${j.blockOwner}-${jIdx}`,
                    category: CATEGORIES.SEMANTICS,
                    severity: 'medium',
                    rule: 'Legacy Comma Join',
                    block: j.blockOwner,
                    line: tokHit ? lineHelper.lineAt(tokHit.start) : (blk ? blk.startLine : 1),
                    entities: [j.source, j.target, j.blockOwner],
                    message: `Implicit ANSI-89 comma join between '${j.source}' and '${j.target}' in ${formatBlockLabel(j.blockOwner)} risks accidental Cartesian products.`,
                    suggestion: `Replace comma join with explicit 'INNER JOIN ${j.target} ON ...' or 'CROSS JOIN'.`
                });
                return;
            }

            // Check join key data types when DDL is available
            const ownerEnt = parsedData.tables[j.blockOwner];
            const aliasMap = (ownerEnt && ownerEnt.aliasMap) || parsedData.aliasMap || {};
            const pairs = SQLMindMapParser.parseJoinConditionPairs(j.condition);

            pairs.forEach(p => {
                const t1 = aliasMap[p.leftAlias] || p.leftAlias;
                const t2 = aliasMap[p.rightAlias] || p.rightAlias;
                const type1 = resolveColumnDDLType(t1, p.leftCol);
                const type2 = resolveColumnDDLType(t2, p.rightCol);
                if (!type1 || !type2) return;

                const baseType = (tp) => tp.replace(/\([^)]*\)/g, '').trim().toUpperCase();
                const bt1 = baseType(type1);
                const bt2 = baseType(type2);

                if (bt1 && bt2 && bt1 !== bt2) {
                    const tokHit = findTableLineInBlock(blk, j.target, true);
                    addFinding({
                        id: `sem-typemismatch-${j.blockOwner}-${t1}-${t2}-${p.leftCol}`,
                        category: CATEGORIES.SEMANTICS,
                        severity: (bt1.includes('VARCHAR') && bt2.includes('VARCHAR')) ? 'high' : 'medium',
                        rule: 'Join Key Type Mismatch (CONVERT_IMPLICIT)',
                        block: j.blockOwner,
                        line: tokHit ? lineHelper.lineAt(tokHit.start) : (blk ? blk.startLine : 1),
                        entities: [t1, t2, j.blockOwner],
                        message: `Join predicate '${t1}.${p.leftCol}' (${type1}) = '${t2}.${p.rightCol}' (${type2}) mixes types and may trigger CONVERT_IMPLICIT scans in T-SQL.`,
                        suggestion: `Align join key data types (${type1} vs ${type2}) across schema definitions.`
                    });
                }
            });
        });

        // ---------------------------------------------------------------------
        // 5G. NON-EXISTENT COLUMN VALIDATION (Base Tables with DDL, CTEs & Derived Subqueries)
        // ---------------------------------------------------------------------
        const authoritativeCols = {};
        const invalidPropagatedCols = {};

        // 1. Populate authoritative column sets for base tables with DDL
        Object.entries(parsedData.tables).forEach(([k, ent]) => {
            if (!ent || ent.type === 'cte' || ent.type === 'output') return;
            if (ent.sql) return; // Populated by SELECT ... INTO / INSERT ... SELECT below
            let ddlEntry = (ddlSchemas && ddlSchemas[k]) || (ent.hasDDL ? ent : null);
            if (!ddlEntry && ddlSchemas) {
                const matchKey = Object.keys(ddlSchemas).find(dk => ddlSchemas[dk] && ddlSchemas[dk].name === k);
                if (matchKey) ddlEntry = ddlSchemas[matchKey];
            }
            if (ddlEntry && ddlEntry.columns && ddlEntry.columns.length > 0) {
                authoritativeCols[k] = new Set(ddlEntry.columns.map(c => c.name.toLowerCase()));
            } else {
                authoritativeCols[k] = null;
            }
        });

        // 2. Populate authoritative column sets for CTEs in forward topological order
        cteOrder.forEach(cteName => {
            const ent = parsedData.tables[cteName];
            const blk = blocks[cteName];
            if (!ent || !blk) {
                authoritativeCols[cteName] = null;
                return;
            }
            if (ent.explicitColNames && ent.explicitColNames.length > 0) {
                authoritativeCols[cteName] = new Set(ent.explicitColNames.map(n => n.toLowerCase()));
                return;
            }
            const deps = getBlockDeps(cteName);
            const hasStar = blk.selectItems.some(si => si.isStar) || (ent.columns || []).some(c => c.name === '*');
            if (!hasStar) {
                const colSet = new Set();
                blk.selectItems.forEach(si => {
                    if (si.colName && !/^expr_\d+$/.test(si.colName)) colSet.add(si.colName.toLowerCase());
                });
                (ent.columns || []).forEach(c => {
                    if (c.name && c.name !== '*' && !/^expr_\d+$/.test(c.name)) colSet.add(c.name.toLowerCase());
                });
                authoritativeCols[cteName] = colSet.size > 0 ? colSet : null;
            } else {
                // Star CTE is authoritative only if parser expanded '*' AND every dependency is authoritative
                const hasRawStar = (ent.columns || []).some(c => c.name === '*');
                const allDepsClosed = deps.length > 0 && deps.every(d => !!authoritativeCols[d]);
                if (!hasRawStar && allDepsClosed && ent.columns && ent.columns.length > 0) {
                    authoritativeCols[cteName] = new Set(ent.columns.map(c => c.name.toLowerCase()));
                } else {
                    authoritativeCols[cteName] = null;
                }
            }
        });

        // Also populate SELECT ... INTO #temp_table entities if any
        Object.entries(parsedData.tables).forEach(([k, ent]) => {
            if (ent && ent.type === 'temp_table' && ent.sql && authoritativeCols[k] === undefined) {
                const hasRawStar = (ent.columns || []).some(c => c.name === '*');
                const deps = getBlockDeps(k);
                if (!hasRawStar && ent.columns && ent.columns.length > 0 && (deps.length === 0 || deps.every(d => !!authoritativeCols[d]))) {
                    authoritativeCols[k] = new Set(ent.columns.map(c => c.name.toLowerCase()));
                } else {
                    authoritativeCols[k] = null;
                }
            }
        });

        const SQL_EXPR_SKIP_KW = new Set([
            'SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'BY', 'HAVING', 'AS', 'ON', 'AND', 'OR',
            'NOT', 'IN', 'IS', 'NULL', 'LIKE', 'ILIKE', 'BETWEEN', 'EXISTS', 'CASE', 'WHEN', 'THEN',
            'ELSE', 'END', 'ASC', 'DESC', 'DISTINCT', 'ALL', 'TOP', 'PERCENT', 'TIES', 'OVER',
            'PARTITION', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'APPLY',
            'CAST', 'CONVERT', 'TRY_CAST', 'TRY_CONVERT', 'COALESCE', 'ROW_NUMBER', 'RANK',
            'DENSE_RANK', 'NTILE', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'WITH', 'INTO', 'VALUES',
            'SET', 'LIMIT', 'OFFSET', 'FETCH', 'NEXT', 'ONLY', 'USING', 'MATCHED', 'PIVOT', 'UNPIVOT'
        ]);

        const UNQUALIFIED_NON_COLS = new Set([
            'TRUE', 'FALSE', 'UNKNOWN', 'DEFAULT', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP',
            'CURRENT_USER', 'SESSION_USER', 'SYSTEM_USER', 'USER', 'SYSDATETIME', 'GETDATE', 'GETUTCDATE',
            'ROW', 'ROWS', 'RANGE', 'GROUPS', 'UNBOUNDED', 'PRECEDING', 'FOLLOWING', 'CURRENT',
            'FIRST', 'LAST', 'NULLS', 'ASC', 'DESC', 'ROLLUP', 'CUBE', 'GROUPING', 'SETS',
            'FINAL', 'GLOBAL', 'ANY', 'SOME', 'OUT', 'OUTPUT', 'INSERTED', 'DELETED',
            'VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
            'DECIMAL', 'NUMERIC', 'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY', 'DATE', 'DATETIME', 'DATETIME2',
            'SMALLDATETIME', 'DATETIMEOFFSET', 'TIME', 'BIT', 'BINARY', 'VARBINARY', 'TEXT', 'NTEXT',
            'XML', 'JSON', 'UNIQUEIDENTIFIER', 'SQL_VARIANT', 'INT64', 'INT32', 'UINT64', 'FLOAT32', 'FLOAT64', 'STRING'
        ]);

        const DATE_UNIT_FUNCS = new Set([
            'DATEPART', 'DATEDIFF', 'DATEDIFF_BIG', 'DATEADD', 'DATENAME', 'DATETRUNC',
            'TIMESTAMPDIFF', 'TIMESTAMPADD', 'EXTRACT'
        ]);

        const INTERVAL_UNITS = new Set([
            'YEAR', 'YEARS', 'QUARTER', 'QUARTERS', 'MONTH', 'MONTHS', 'WEEK', 'WEEKS',
            'DAY', 'DAYS', 'HOUR', 'HOURS', 'MINUTE', 'MINUTES', 'SECOND', 'SECONDS', 'MILLISECOND', 'MILLISECONDS'
        ]);

        const reportedMissingKeys = new Set();

        const recordMissingColumnFinding = (bKey, clauseLabel, targetEntity, isDerived, missingCol, rawRef, tokOffset) => {
            const dedupKey = `${bKey}:${targetEntity || '*'}:${missingCol}`;
            if (reportedMissingKeys.has(dedupKey)) return;
            reportedMissingKeys.add(dedupKey);

            const lineNum = lineHelper.lineAt(tokOffset);
            let entityKindLabel = 'table';
            let validSet = null;
            const linkedEntities = [bKey];

            if (isDerived) {
                entityKindLabel = `subquery '${targetEntity}'`;
            } else if (targetEntity) {
                const tEnt = parsedData.tables[targetEntity];
                const kind = tEnt && tEnt.type === 'cte' ? 'CTE' : (tEnt && tEnt.type === 'temp_table' ? 'temp table' : 'table');
                entityKindLabel = `${kind} '${targetEntity}'`;
                validSet = authoritativeCols[targetEntity];
                if (!linkedEntities.includes(targetEntity)) linkedEntities.unshift(targetEntity);
            }

            const message = targetEntity ?
                `Column '${missingCol}' (referenced as '${rawRef}' in ${clauseLabel}) does not exist in ${entityKindLabel} (${formatBlockLabel(bKey)}).` :
                `Column '${missingCol}' (in ${clauseLabel} of ${formatBlockLabel(bKey)}) does not exist in any table or CTE in scope.`;

            const suggestion = targetEntity && validSet ?
                buildMissingColSuggestion(missingCol, entityKindLabel, validSet) :
                `Verify column '${missingCol}' against the schemas of tables/CTEs in ${formatBlockLabel(bKey)}.`;

            addFinding({
                id: `sem-missingcol-${bKey}-${targetEntity || 'scope'}-${missingCol}`,
                category: CATEGORIES.SEMANTICS,
                severity: 'high',
                rule: 'Non-Existent Column',
                block: bKey,
                line: lineNum,
                entities: linkedEntities,
                table: targetEntity || null,
                column: missingCol,
                message: message,
                suggestion: suggestion
            });
        };

        const validateExpressionSlice = (exprToks, bKey, clauseLabel, scope, outerAliasMap) => {
            let foundMissingOrInvalid = null;
            const nonWs = exprToks.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');

            for (let i = 0; i < nonWs.length; i++) {
                const t = nonWs[i];

                // Nested scalar / EXISTS / IN subquery: ( SELECT ... )
                if (t.type === 'PUNCTUATION' && t.value === '(' &&
                    i + 1 < nonWs.length && nonWs[i + 1].type === 'KEYWORD' &&
                    (nonWs[i + 1].value === 'SELECT' || nonWs[i + 1].value === 'WITH')) {
                    let d = 1;
                    let k = i + 1;
                    const subToks = [];
                    while (k < nonWs.length && d > 0) {
                        if (nonWs[k].type === 'PUNCTUATION' && nonWs[k].value === '(') d++;
                        else if (nonWs[k].type === 'PUNCTUATION' && nonWs[k].value === ')') {
                            d--;
                            if (d === 0) break;
                        }
                        subToks.push(nonWs[k]);
                        k++;
                    }
                    const combinedOuter = Object.assign({}, outerAliasMap || {}, scope.directAliasMap);
                    validateSelectArmList(subToks, bKey, combinedOuter, true);
                    i = k;
                    continue;
                }

                // Skip CAST(... AS <type>), Postgres ::<type>, CONVERT(<type>, ...), DATEPART(<unit>, ...), and INTERVAL units
                if (i > 0 && nonWs[i - 1].type === 'KEYWORD' && nonWs[i - 1].value === 'AS') continue;
                if (i > 0 && nonWs[i - 1].value === '::') continue;
                if (i >= 2 && nonWs[i - 1].value === '(' && ['CONVERT', 'TRY_CONVERT'].includes((nonWs[i - 2].value || '').toUpperCase())) continue;
                if (i >= 2 && nonWs[i - 1].value === '(' && DATE_UNIT_FUNCS.has((nonWs[i - 2].value || '').toUpperCase())) continue;
                if (!t.quoted && INTERVAL_UNITS.has((t.value || '').toUpperCase()) && i > 0 &&
                    (nonWs[i - 1].type === 'NUMBER' || nonWs[i - 1].type === 'STRING' || (nonWs[i - 1].value || '').toUpperCase() === 'INTERVAL')) {
                    continue;
                }

                if (t.type === 'IDENTIFIER' || (t.type === 'KEYWORD' && !SQL_EXPR_SKIP_KW.has(t.value))) {
                    const firstName = cleanIdent(t);
                    if (!firstName || firstName.startsWith('@') || firstName.startsWith('$') || firstName.startsWith('#')) continue;

                    const chain = [firstName];
                    const chainToks = [t];
                    let endI = i;
                    while (endI + 2 < nonWs.length && nonWs[endI + 1].value === '.') {
                        const nxt = nonWs[endI + 2];
                        if (nxt.value === '*') {
                            chain.push('*');
                            chainToks.push(nxt);
                            endI += 2;
                            break;
                        }
                        if (nxt.type === 'IDENTIFIER' || nxt.type === 'KEYWORD') {
                            chain.push(cleanIdent(nxt));
                            chainToks.push(nxt);
                            endI += 2;
                        } else {
                            break;
                        }
                    }

                    const isFollowedByParen = endI + 1 < nonWs.length && nonWs[endI + 1].value === '(';
                    if (isFollowedByParen) {
                        // Only check `alias.col.method(...)` if `chain[0]` is a known table alias and `chain.length >= 3`
                        if (!(chain.length >= 3 && (scope.allAliases.has(chain[0]) || (outerAliasMap && outerAliasMap[chain[0]])))) {
                            i = endI;
                            continue;
                        }
                    }

                    if (chain[chain.length - 1] === '*') {
                        i = endI;
                        continue;
                    }

                    if (chain.length >= 2) {
                        let pfx = chain[chain.length - 2];
                        let col = chain[chain.length - 1];
                        let colTok = chainToks[chainToks.length - 1];

                        if (chain.length >= 3 && (scope.allAliases.has(chain[0]) || (outerAliasMap && outerAliasMap[chain[0]]))) {
                            pfx = chain[0];
                            col = chain[1];
                            colTok = chainToks[1];
                        }

                        if (scope.opaqueAliases.has(pfx)) {
                            i = endI;
                            continue;
                        }

                        if (scope.derivedColsMap[pfx]) {
                            const dCols = scope.derivedColsMap[pfx];
                            if (!dCols.has(col)) {
                                recordMissingColumnFinding(bKey, clauseLabel, pfx, true, col, `${pfx}.${col}`, colTok.start);
                                foundMissingOrInvalid = pfx;
                            }
                            i = endI;
                            continue;
                        }

                        const resolvedEnt = scope.directAliasMap[pfx] || (outerAliasMap && outerAliasMap[pfx]) || null;
                        if (resolvedEnt) {
                            const validSet = authoritativeCols[resolvedEnt];
                            if (validSet && !validSet.has(col)) {
                                recordMissingColumnFinding(bKey, clauseLabel, resolvedEnt, false, col, `${pfx}.${col}`, colTok.start);
                                foundMissingOrInvalid = resolvedEnt;
                            } else if (invalidPropagatedCols[resolvedEnt] && invalidPropagatedCols[resolvedEnt].has(col)) {
                                foundMissingOrInvalid = resolvedEnt;
                            }
                        }

                        i = endI;
                        continue;
                    }

                    // Unqualified identifier (`chain.length === 1`)
                    const derivedSets = Object.values(scope.derivedColsMap);
                    if (!scope.isCorrelatedSubquery && !scope.hasOpenSource && (scope.armEntities.length > 0 || derivedSets.length > 0)) {
                        if (!t.quoted && UNQUALIFIED_NON_COLS.has((t.value || '').toUpperCase())) continue;
                        if (scope.allowedAliases && scope.allowedAliases.has(firstName)) continue;

                        const existsInEntity = scope.armEntities.some(entKey => {
                            const vSet = authoritativeCols[entKey];
                            return vSet && vSet.has(firstName);
                        });
                        const existsInDerived = derivedSets.some(dSet => dSet && dSet.has(firstName));
                        if (!existsInEntity && !existsInDerived) {
                            const singleTarget = (scope.armEntities.length === 1 && derivedSets.length === 0) ? scope.armEntities[0] : null;
                            recordMissingColumnFinding(bKey, clauseLabel, singleTarget, false, firstName, firstName, t.start);
                            foundMissingOrInvalid = singleTarget || scope.armEntities[0] || 'subquery';
                        } else if (scope.armEntities.length === 1 && derivedSets.length === 0 && invalidPropagatedCols[scope.armEntities[0]] && invalidPropagatedCols[scope.armEntities[0]].has(firstName)) {
                            foundMissingOrInvalid = scope.armEntities[0];
                        }
                    }
                }
            }
            return foundMissingOrInvalid;
        };

        function validateSelectArmList(tokenStream, bKey, outerAliasMap, isCorrelatedSubquery) {
            const arms = splitBlockSelectArms(tokenStream);
            if (arms.length === 0) return;

            const firstArmAnalyzed = analyzeBlockTokens(arms[0], 0, lineHelper);
            const firstArmOutputAliases = new Set(firstArmAnalyzed.selectItems.map(si => si.colName));

            arms.forEach((armToks, armIdx) => {
                const scope = extractArmSourceScope(armToks, authoritativeCols, lineHelper);
                scope.isCorrelatedSubquery = !!isCorrelatedSubquery;

                // Validate any derived subqueries inside FROM / JOIN first
                scope.derivedSubqueries.forEach(subToks => {
                    validateSelectArmList(subToks, bKey, outerAliasMap, false);
                });

                const analyzedArm = armIdx === 0 ? firstArmAnalyzed : analyzeBlockTokens(armToks, 0, lineHelper);
                const armOutputAliases = new Set(analyzedArm.selectItems.map(si => si.colName));

                // 1. Validate SELECT items (allowing lateral references to earlier aliases in the same SELECT)
                const seenSelectAliases = new Set();
                analyzedArm.selectItems.forEach(si => {
                    if (!si.isStar) {
                        const exprToks = stripSelectItemAliasTokens(si.tokens);
                        scope.allowedAliases = seenSelectAliases;
                        const missingOrigin = validateExpressionSlice(exprToks, bKey, 'SELECT', scope, outerAliasMap);
                        if (missingOrigin && !isCorrelatedSubquery) {
                            if (!invalidPropagatedCols[bKey]) invalidPropagatedCols[bKey] = new Set();
                            invalidPropagatedCols[bKey].add(si.colName);
                            const ownerEnt = parsedData.tables[bKey];
                            if (ownerEnt && ownerEnt.columns) {
                                ownerEnt.columns.forEach(ec => {
                                    if (ec.name && ec.name.toLowerCase() === si.colName) {
                                        ec.isMissing = true;
                                        ec.missingFrom = missingOrigin;
                                    }
                                });
                            }
                        }
                    }
                    if (si.colName) seenSelectAliases.add(si.colName);
                });

                // 2. Validate JOIN ON predicates
                scope.allowedAliases = new Set();
                scope.onSegments.forEach(onToks => {
                    validateExpressionSlice(onToks, bKey, 'JOIN ON', scope, outerAliasMap);
                });

                // 3. Validate WHERE predicates (allowing lateral SELECT aliases in dialects like ClickHouse only if explicitly aliased)
                scope.allowedAliases = armOutputAliases;
                if (analyzedArm.clauses.where.length > 0) {
                    validateExpressionSlice(analyzedArm.clauses.where, bKey, 'WHERE', scope, outerAliasMap);
                }

                // 4. Validate GROUP BY & HAVING
                if (analyzedArm.clauses.groupBy.length > 0) {
                    validateExpressionSlice(analyzedArm.clauses.groupBy, bKey, 'GROUP BY', scope, outerAliasMap);
                }
                if (analyzedArm.clauses.having.length > 0) {
                    validateExpressionSlice(analyzedArm.clauses.having, bKey, 'HAVING', scope, outerAliasMap);
                }

                // 5. Validate ORDER BY (union-wide aliases from arm 0 + current arm aliases)
                if (analyzedArm.clauses.orderBy.length > 0) {
                    scope.allowedAliases = new Set([...firstArmOutputAliases, ...armOutputAliases]);
                    validateExpressionSlice(analyzedArm.clauses.orderBy, bKey, 'ORDER BY', scope, outerAliasMap);
                }
            });
        }

        const forwardBlockKeys = [...cteOrder, ...(blocks.main_query_output ? ['main_query_output'] : [])];
        forwardBlockKeys.forEach(bKey => {
            const blk = blocks[bKey];
            if (!blk || !blk.tokens) return;
            validateSelectArmList(blk.tokens, bKey, null, false);
        });

        // Sort findings by severity then line number
        findings.sort((a, b) => {
            const sevDiff = (SEVERITY_ORDER[a.severity] || 9) - (SEVERITY_ORDER[b.severity] || 9);
            if (sevDiff !== 0) return sevDiff;
            return (a.line || 0) - (b.line || 0);
        });

        const byCategory = {
            cte: findings.filter(f => f.category === CATEGORIES.CTE),
            scans: findings.filter(f => f.category === CATEGORIES.SCANS),
            diamond: findings.filter(f => f.category === CATEGORIES.DIAMOND),
            sarg: findings.filter(f => f.category === CATEGORIES.SARG),
            semantics: findings.filter(f => f.category === CATEGORIES.SEMANTICS)
        };

        return {
            findings,
            byCategory,
            byEntity: emptyResult.byEntity,
            unusedCteCols,
            deadCtes,
            blocks,
            cteOrder
        };
    }

    // =========================================================================
    // SQL REFACTORING / ANNOTATION GENERATOR
    // =========================================================================
    function generateAuditedSQL(sqlText, auditResult, selectedCategory = 'all', autoPruneCte = true) {
        if (!sqlText || !auditResult) return { query: sqlText || '', count: 0 };

        const relevantFindings = selectedCategory === 'all' ?
            auditResult.findings :
            (auditResult.byCategory[selectedCategory] || []);

        let workingSQL = sqlText;

        // 1. Apply AST-safe CTE column & dead-CTE pruning when viewing 'all' or 'cte' and autoPruneCte is true
        const shouldPrune = autoPruneCte && (selectedCategory === 'all' || selectedCategory === 'cte');

        if (shouldPrune && (auditResult.unusedCteCols.size > 0 || auditResult.deadCtes.size > 0)) {
            const edits = []; // { start, end, replacement }
            const cteOrder = auditResult.cteOrder || [];
            const liveCtes = cteOrder.filter(c => !auditResult.deadCtes.has(c));

            if (cteOrder.length > 0 && liveCtes.length === 0 && auditResult.deadCtes.size > 0) {
                // Every CTE in the WITH clause is unreferenced: comment out entire WITH block preserving line count
                const firstBlk = auditResult.blocks[cteOrder[0]];
                const lastBlk = auditResult.blocks[cteOrder[cteOrder.length - 1]];
                if (firstBlk && lastBlk) {
                    const rawWith = sqlText.substring(firstBlk.withStartOffset, lastBlk.declEndWithCommaOffset);
                    edits.push({
                        start: firstBlk.withStartOffset,
                        end: lastBlk.declEndWithCommaOffset,
                        replacement: `/* [PRUNED UNREFERENCED WITH BLOCK] ${rawWith.replace(/\*\//g, '* /')} */`
                    });
                }
            } else {
                const lastLiveCte = liveCtes[liveCtes.length - 1];

                cteOrder.forEach(cteName => {
                    const blk = auditResult.blocks[cteName];
                    if (!blk) return;

                    if (auditResult.deadCtes.has(cteName)) {
                        const rawCte = sqlText.substring(blk.declStartOffset, blk.declEndWithCommaOffset);
                        edits.push({
                            start: blk.declStartOffset,
                            end: blk.declEndWithCommaOffset,
                            replacement: `/* [PRUNED UNREFERENCED CTE: ${cteName}] ${rawCte.replace(/\*\//g, '* /')} */`
                        });
                        return;
                    }

                    // If this is the last live CTE and a dead CTE originally followed it, strip its trailing comma
                    if (cteName === lastLiveCte && blk.declEndWithCommaOffset > blk.declEndOffset) {
                        edits.push({
                            start: blk.declEndOffset,
                            end: blk.declEndWithCommaOffset,
                            replacement: ''
                        });
                    }

                    const items = blk.selectItems;
                    const keptIndices = [];
                    const prunedIndices = [];

                    items.forEach((si, idx) => {
                        if (!si.isStar && auditResult.unusedCteCols.has(`${cteName}.${si.colName}`)) {
                            prunedIndices.push(idx);
                        } else {
                            keptIndices.push(idx);
                        }
                    });

                    if (prunedIndices.length > 0 && keptIndices.length > 0) {
                        const lastKeptIdx = keptIndices[keptIndices.length - 1];

                        items.forEach((si, idx) => {
                            const isPruned = prunedIndices.includes(idx);
                            if (isPruned) {
                                // Preserve line breaks so downstream line numbers remain exact
                                const rawSlice = sqlText.substring(si.startOffset, si.endOffsetWithComma);
                                edits.push({
                                    start: si.startOffset,
                                    end: si.endOffsetWithComma,
                                    replacement: `/* [PRUNED UNUSED: ${si.colName}] ${rawSlice.replace(/\*\//g, '* /')} */`
                                });
                            } else if (idx === lastKeptIdx && si.commaToken) {
                                edits.push({
                                    start: si.exprEndOffset,
                                    end: si.endOffsetWithComma,
                                    replacement: ''
                                });
                            }
                        });
                    }
                });
            }

            // Apply character-offset edits from end to start so offsets stay exact
            edits.sort((a, b) => b.start - a.start);
            edits.forEach(ed => {
                workingSQL = workingSQL.substring(0, ed.start) + ed.replacement + workingSQL.substring(ed.end);
            });
        }

        // 2. Append concise inline diagnostic comments on lines for non-pruned findings in the selected category
        const lines = workingSQL.split('\n');
        const annotatedLines = new Set();

        relevantFindings.forEach(f => {
            if (shouldPrune && (f.rule === 'Unused CTE Column' || f.rule === 'Unreferenced CTE')) return;
            const idx = Math.max(0, Math.min(lines.length - 1, (f.line || 1) - 1));
            const key = `${idx}:${f.rule}`;
            if (annotatedLines.has(key)) return;
            annotatedLines.add(key);

            if (!lines[idx].includes(`[${f.rule}]`)) {
                lines[idx] = `${lines[idx]} -- [${f.rule}] ${f.message}`;
            }
        });

        if (relevantFindings.length === 0) {
            lines.unshift(`-- [AUDIT PASSED: 0 issues detected in ${selectedCategory.toUpperCase()} check]`);
        }

        return {
            query: lines.join('\n'),
            count: relevantFindings.length
        };
    }

    return {
        CATEGORIES,
        auditSQL,
        generateAuditedSQL,
        locateQueryBlocks
    };
});
