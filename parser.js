// parser.js - SQL Mind Map T-SQL & ANSI SQL Parser Engine

const SQLMindMapParser = {
    // -------------------------------------------------------------------------
    // 1. Tokenizer
    // -------------------------------------------------------------------------
    tokenizeSQL(sqlText) {
        const tokens = [];
        let i = 0;
        const length = sqlText ? sqlText.length : 0;

        const KEYWORDS = new Set([
            'SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'BY', 'HAVING', 'LIMIT',
            'OFFSET', 'FETCH', 'NEXT', 'TOP', 'PERCENT', 'TIES', 'DISTINCT', 'ALL',
            'INTO', 'AS', 'WITH', 'RECURSIVE', 'UNION', 'INTERSECT', 'EXCEPT',
            'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'NATURAL',
            'APPLY', 'PIVOT', 'UNPIVOT', 'ON', 'USING', 'INSERT', 'UPDATE', 'DELETE',
            'MERGE', 'MATCHED', 'VALUES', 'OUTPUT', 'SET', 'CREATE', 'ALTER', 'DROP',
            'TRUNCATE', 'TABLE', 'VIEW', 'PROCEDURE', 'PROC', 'FUNCTION', 'INDEX',
            'CONSTRAINT', 'PRIMARY', 'FOREIGN', 'KEY', 'REFERENCES', 'UNIQUE',
            'CHECK', 'DEFAULT', 'IDENTITY', 'CLUSTERED', 'NONCLUSTERED', 'PERSISTED',
            'IF', 'ELSE', 'BEGIN', 'END', 'TRY', 'CATCH', 'TRAN', 'TRANSACTION',
            'COMMIT', 'ROLLBACK', 'DISTRIBUTED', 'GO', 'EXEC', 'EXECUTE', 'RETURN',
            'RETURNS', 'DECLARE', 'CASE', 'WHEN', 'THEN', 'OVER', 'PARTITION',
            'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'LIKE', 'BETWEEN', 'EXISTS',
            'CAST', 'CONVERT', 'TRY_CAST', 'TRY_CONVERT', 'COALESCE', 'ROW_NUMBER',
            'RANK', 'DENSE_RANK', 'NTILE', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX',
            'SCHEMABINDING'
        ]);

        while (i < length) {
            const char = sqlText[i];
            const nextChar = sqlText[i + 1] || '';

            // Whitespace
            if (/\s/.test(char)) {
                let start = i;
                while (i < length && /\s/.test(sqlText[i])) i++;
                tokens.push({ type: 'WHITESPACE', value: sqlText.substring(start, i), start, end: i });
                continue;
            }

            // Line comment (-- ...)
            if (char === '-' && nextChar === '-') {
                let start = i;
                i += 2;
                while (i < length && sqlText[i] !== '\n' && sqlText[i] !== '\r') i++;
                tokens.push({ type: 'COMMENT', value: sqlText.substring(start, i), start, end: i });
                continue;
            }

            // Nested-aware block comment (/* ... /* ... */ ... */) supported by T-SQL
            if (char === '/' && nextChar === '*') {
                let start = i;
                let depth = 1;
                i += 2;
                while (i < length && depth > 0) {
                    if (sqlText[i] === '/' && sqlText[i + 1] === '*') {
                        depth++;
                        i += 2;
                    } else if (sqlText[i] === '*' && sqlText[i + 1] === '/') {
                        depth--;
                        i += 2;
                    } else {
                        i++;
                    }
                }
                tokens.push({ type: 'COMMENT', value: sqlText.substring(start, i), start, end: i });
                continue;
            }

            // String literal: '...' or N'...' with '' escape
            if (char === "'" || ((char === 'N' || char === 'n') && nextChar === "'")) {
                let start = i;
                if (char === 'N' || char === 'n') i++;
                i++;
                while (i < length) {
                    if (sqlText[i] === "'") {
                        if (sqlText[i + 1] === "'") {
                            i += 2;
                            continue;
                        }
                        i++;
                        break;
                    }
                    i++;
                }
                tokens.push({ type: 'STRING', value: sqlText.substring(start, i), start, end: i });
                continue;
            }

            // Bracketed Identifier [dbo].[Table Name] with ]] escape
            if (char === '[') {
                let start = i;
                i++;
                let inner = '';
                while (i < length) {
                    if (sqlText[i] === ']') {
                        if (sqlText[i + 1] === ']') {
                            inner += ']';
                            i += 2;
                            continue;
                        }
                        i++;
                        break;
                    }
                    inner += sqlText[i];
                    i++;
                }
                tokens.push({
                    type: 'IDENTIFIER',
                    value: sqlText.substring(start, i),
                    cleanValue: inner,
                    quoted: true,
                    start,
                    end: i
                });
                continue;
            }

            // Double quoted identifier "Table Name" with "" escape
            if (char === '"') {
                let start = i;
                i++;
                let inner = '';
                while (i < length) {
                    if (sqlText[i] === '"') {
                        if (sqlText[i + 1] === '"') {
                            inner += '"';
                            i += 2;
                            continue;
                        }
                        i++;
                        break;
                    }
                    inner += sqlText[i];
                    i++;
                }
                tokens.push({
                    type: 'IDENTIFIER',
                    value: sqlText.substring(start, i),
                    cleanValue: inner,
                    quoted: true,
                    start,
                    end: i
                });
                continue;
            }

            // Backtick identifier `table_name` with `` escape
            if (char === '`') {
                let start = i;
                i++;
                let inner = '';
                while (i < length) {
                    if (sqlText[i] === '`') {
                        if (sqlText[i + 1] === '`') {
                            inner += '`';
                            i += 2;
                            continue;
                        }
                        i++;
                        break;
                    }
                    inner += sqlText[i];
                    i++;
                }
                tokens.push({
                    type: 'IDENTIFIER',
                    value: sqlText.substring(start, i),
                    cleanValue: inner,
                    quoted: true,
                    start,
                    end: i
                });
                continue;
            }

            // Numbers: integer, decimal, exponential
            if (/\d/.test(char) || (char === '.' && /\d/.test(nextChar))) {
                let start = i;
                let hasDot = false;
                if (char === '.') {
                    hasDot = true;
                    i++;
                }
                while (i < length && /\d/.test(sqlText[i])) i++;
                if (!hasDot && i < length && sqlText[i] === '.' && /\d/.test(sqlText[i + 1])) {
                    i++;
                    while (i < length && /\d/.test(sqlText[i])) i++;
                }
                if (i < length && (sqlText[i] === 'e' || sqlText[i] === 'E')) {
                    let ePos = i;
                    i++;
                    if (i < length && (sqlText[i] === '+' || sqlText[i] === '-')) i++;
                    if (i < length && /\d/.test(sqlText[i])) {
                        while (i < length && /\d/.test(sqlText[i])) i++;
                    } else {
                        i = ePos;
                    }
                }
                tokens.push({ type: 'NUMBER', value: sqlText.substring(start, i), start, end: i });
                continue;
            }

            // Punctuation
            if (/[(),;]/.test(char)) {
                tokens.push({ type: 'PUNCTUATION', value: char, start: i, end: i + 1 });
                i++;
                continue;
            }

            // Multi-character operators
            const twoChar = char + nextChar;
            if (['<>', '!=', '<=', '>=', ':=', '::', '||', '+=', '-=', '*=', '/='].includes(twoChar)) {
                tokens.push({ type: 'OPERATOR', value: twoChar, start: i, end: i + 2 });
                i += 2;
                continue;
            }

            // Identifiers / Keywords (supports T-SQL #temp, ##global_temp, @var, @@sysvar, $partition)
            const identMatch = sqlText.substring(i).match(/^[a-zA-Z_#@$][a-zA-Z0-9_#@$]*/);
            if (identMatch) {
                const val = identMatch[0];
                const upperVal = val.toUpperCase();
                const start = i;
                const end = i + val.length;
                if (KEYWORDS.has(upperVal)) {
                    tokens.push({ type: 'KEYWORD', value: upperVal, original: val, start, end });
                } else {
                    tokens.push({ type: 'IDENTIFIER', value: val, cleanValue: val, start, end });
                }
                i += val.length;
                continue;
            }

            // Single character operators: =, <, >, +, -, *, /, %, &, |, ^, ~, .
            tokens.push({ type: 'OPERATOR', value: char, start: i, end: i + 1 });
            i++;
        }

        return tokens;
    },

    stripCommentsSafe(sqlText) {
        if (!sqlText) return '';
        return this.tokenizeSQL(sqlText)
            .filter(t => t.type !== 'COMMENT')
            .map(t => t.original || t.value)
            .join('');
    },

    // Check whether a BEGIN keyword opens a BEGIN...END compound block (vs BEGIN TRAN / DIALOG / CONVERSATION)
    _isNonBlockBeginAfter(tokens, beginIdx) {
        let k = beginIdx + 1;
        while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
        if (k >= tokens.length) return false;
        if (tokens[k].type === 'PUNCTUATION' && tokens[k].value === ';') return true;
        const nextUpper = (tokens[k].value || '').toUpperCase();
        return ['TRAN', 'TRANSACTION', 'DISTRIBUTED', 'DIALOG', 'CONVERSATION', 'WORK'].includes(nextUpper);
    },

    // -------------------------------------------------------------------------
    // 2. Script & Statement Splitting
    // -------------------------------------------------------------------------
    splitBulkScript(bulkText) {
        if (!bulkText || !bulkText.trim()) return [];

        const statements = [];
        let currentStmt = '';
        let inString = false;
        let inBracket = false;
        let inQuotedIdent = false;
        let inLineComment = false;
        let blockCommentDepth = 0;
        let parenDepth = 0;
        let beginDepth = 0;
        let caseDepth = 0;

        const len = bulkText.length;
        let i = 0;

        while (i < len) {
            const char = bulkText[i];
            const nextChar = bulkText[i + 1] || '';

            if (inString) {
                currentStmt += char;
                if (char === "'") {
                    if (nextChar === "'") {
                        currentStmt += nextChar;
                        i += 2;
                        continue;
                    }
                    inString = false;
                }
                i++;
                continue;
            }

            if (inBracket) {
                currentStmt += char;
                if (char === ']') {
                    if (nextChar === ']') {
                        currentStmt += nextChar;
                        i += 2;
                        continue;
                    }
                    inBracket = false;
                }
                i++;
                continue;
            }

            if (inQuotedIdent) {
                currentStmt += char;
                if (char === '"') {
                    if (nextChar === '"') {
                        currentStmt += nextChar;
                        i += 2;
                        continue;
                    }
                    inQuotedIdent = false;
                }
                i++;
                continue;
            }

            if (inLineComment) {
                currentStmt += char;
                if (char === '\n') inLineComment = false;
                i++;
                continue;
            }

            if (blockCommentDepth > 0) {
                if (char === '/' && nextChar === '*') {
                    currentStmt += '/*';
                    blockCommentDepth++;
                    i += 2;
                    continue;
                }
                if (char === '*' && nextChar === '/') {
                    currentStmt += '*/';
                    blockCommentDepth--;
                    i += 2;
                    continue;
                }
                currentStmt += char;
                i++;
                continue;
            }

            if (char === '-' && nextChar === '-') {
                inLineComment = true;
                currentStmt += char + nextChar;
                i += 2;
                continue;
            }

            if (char === '/' && nextChar === '*') {
                blockCommentDepth = 1;
                currentStmt += char + nextChar;
                i += 2;
                continue;
            }

            if ((char === 'N' || char === 'n') && nextChar === "'") {
                const prev = i > 0 ? bulkText[i - 1] : ' ';
                if (!/[a-zA-Z0-9_#@$]/.test(prev)) {
                    inString = true;
                    currentStmt += char + nextChar;
                    i += 2;
                    continue;
                }
            }

            if (char === "'") {
                inString = true;
                currentStmt += char;
                i++;
                continue;
            }

            if (char === '[') {
                inBracket = true;
                currentStmt += char;
                i++;
                continue;
            }

            if (char === '"') {
                inQuotedIdent = true;
                currentStmt += char;
                i++;
                continue;
            }

            if (char === '(') parenDepth++;
            if (char === ')' && parenDepth > 0) parenDepth--;

            // Check for GO batch separator on its own line
            const isStartOfLine = (i === 0 || bulkText[i - 1] === '\n' || bulkText[i - 1] === '\r');
            if (isStartOfLine) {
                let lineIdx = i;
                while (lineIdx < len && (bulkText[lineIdx] === ' ' || bulkText[lineIdx] === '\t')) lineIdx++;
                if ((bulkText[lineIdx] === 'G' || bulkText[lineIdx] === 'g') &&
                    (bulkText[lineIdx + 1] === 'O' || bulkText[lineIdx + 1] === 'o')) {
                    let j = lineIdx + 2;
                    while (j < len && (bulkText[j] === ' ' || bulkText[j] === '\t')) j++;
                    while (j < len && /\d/.test(bulkText[j])) j++;
                    while (j < len && (bulkText[j] === ' ' || bulkText[j] === '\t')) j++;
                    if (j >= len || bulkText[j] === '\r' || bulkText[j] === '\n' || (bulkText[j] === '-' && bulkText[j + 1] === '-')) {
                        if (j < len && bulkText[j] === '-') {
                            while (j < len && bulkText[j] !== '\r' && bulkText[j] !== '\n') j++;
                        }
                        if (currentStmt.trim()) statements.push(currentStmt.trim());
                        currentStmt = '';
                        i = j;
                        while (i < len && (bulkText[i] === '\r' || bulkText[i] === '\n')) i++;
                        parenDepth = 0;
                        beginDepth = 0;
                        caseDepth = 0;
                        continue;
                    }
                }
            }

            // Track BEGIN...END and CASE...END at parenDepth 0
            if (parenDepth === 0 && /[a-zA-Z_]/.test(char)) {
                const prevChar = i > 0 ? bulkText[i - 1] : ' ';
                if (!/[a-zA-Z0-9_#@$]/.test(prevChar)) {
                    const wordMatch = bulkText.substring(i).match(/^[a-zA-Z_]+/);
                    if (wordMatch) {
                        const word = wordMatch[0].toUpperCase();
                        if (word === 'BEGIN') {
                            // Peek next word to exclude BEGIN TRAN[SACTION] / DISTRIBUTED / DIALOG / CONVERSATION / WORK / ;
                            const afterBegin = bulkText.substring(i + wordMatch[0].length);
                            const nextTokenMatch = afterBegin.match(/^(?:\s|--[^\r\n]*|\/\*[\s\S]*?\*\/)*(;|[a-zA-Z_]+)/);
                            const nextWord = nextTokenMatch ? nextTokenMatch[1].toUpperCase() : '';
                            if (![';', 'TRAN', 'TRANSACTION', 'DISTRIBUTED', 'DIALOG', 'CONVERSATION', 'WORK'].includes(nextWord)) {
                                beginDepth++;
                            }
                        } else if (word === 'CASE') {
                            caseDepth++;
                        } else if (word === 'END') {
                            if (caseDepth > 0) {
                                caseDepth--;
                            } else if (beginDepth > 0) {
                                beginDepth--;
                            }
                        }
                        currentStmt += wordMatch[0];
                        i += wordMatch[0].length;
                        continue;
                    }
                }
            }

            // Semicolon split: only if parenDepth === 0 and beginDepth === 0
            if (char === ';' && parenDepth === 0 && beginDepth === 0) {
                if (currentStmt.trim()) statements.push(currentStmt.trim());
                currentStmt = '';
                i++;
                continue;
            }

            currentStmt += char;
            i++;
        }

        if (currentStmt.trim()) statements.push(currentStmt.trim());
        return statements;
    },

    splitStatements(tokens) {
        const statements = [];
        let currentStmt = [];
        let parenDepth = 0;
        let beginDepth = 0;
        let caseDepth = 0;

        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i];

            if (t.type === 'PUNCTUATION' && t.value === '(') parenDepth++;
            if (t.type === 'PUNCTUATION' && t.value === ')' && parenDepth > 0) parenDepth--;

            if (parenDepth === 0 && t.type === 'KEYWORD') {
                if (t.value === 'BEGIN') {
                    if (!this._isNonBlockBeginAfter(tokens, i)) {
                        beginDepth++;
                    }
                } else if (t.value === 'CASE') {
                    caseDepth++;
                } else if (t.value === 'END') {
                    if (caseDepth > 0) caseDepth--;
                    else if (beginDepth > 0) beginDepth--;
                }
            }

            if (t.type === 'PUNCTUATION' && t.value === ';' && parenDepth === 0 && beginDepth === 0) {
                if (currentStmt.some(tok => tok.type !== 'WHITESPACE' && tok.type !== 'COMMENT')) {
                    statements.push(currentStmt);
                }
                currentStmt = [];
                continue;
            }

            currentStmt.push(t);
        }

        if (currentStmt.some(tok => tok.type !== 'WHITESPACE' && tok.type !== 'COMMENT')) {
            statements.push(currentStmt);
        }
        return statements;
    },

    // -------------------------------------------------------------------------
    // 3. DDL Parsing (CREATE TABLE, ALTER TABLE, CREATE INDEX)
    // -------------------------------------------------------------------------
    parseDDL(ddlText) {
        const schemas = {};
        if (!ddlText || !ddlText.trim()) return schemas;

        const tokens = this.tokenizeSQL(ddlText);
        let i = 0;

        const cleanIdent = (val) => {
            if (!val) return '';
            return val.replace(/[`"\[\]]/g, '').trim().toLowerCase();
        };

        while (i < tokens.length) {
            const t = tokens[i];

            // CREATE TABLE [IF NOT EXISTS] [schema].[table] ( ... )
            if (t.type === 'KEYWORD' && t.value === 'CREATE') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TABLE') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                    if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'IF') {
                        j++;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'NOT') j++;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'EXISTS') j++;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    }

                    let tableNameParts = [];
                    while (j < tokens.length) {
                        const tok = tokens[j];
                        if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') { j++; continue; }
                        if (tok.type === 'IDENTIFIER' || tok.type === 'KEYWORD') {
                            tableNameParts.push(tok.cleanValue || tok.original || tok.value);
                            j++;
                            let k = j;
                            while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                            if (k < tokens.length && tokens[k].type === 'OPERATOR' && tokens[k].value === '.') {
                                j = k + 1;
                            } else {
                                break;
                            }
                        } else {
                            break;
                        }
                    }

                    const rawTableName = tableNameParts.join('.');
                    const tableName = cleanIdent(tableNameParts[tableNameParts.length - 1] || '');
                    const fullName = cleanIdent(rawTableName);

                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        const ddlStartIndex = t.start;
                        let parenDepth = 1;
                        j++;

                        const bodyTokens = [];
                        while (j < tokens.length) {
                            const bt = tokens[j];
                            if (bt.type === 'PUNCTUATION' && bt.value === '(') parenDepth++;
                            if (bt.type === 'PUNCTUATION' && bt.value === ')') {
                                parenDepth--;
                                if (parenDepth === 0) break;
                            }
                            bodyTokens.push(bt);
                            j++;
                        }

                        const ddlEndIndex = (j < tokens.length) ? tokens[j].end : ddlText.length;
                        const rawDDL = ddlText.substring(ddlStartIndex, ddlEndIndex);

                        const columns = [];
                        const colItems = [];
                        let currentItem = [];
                        let depth = 0;

                        for (const bt of bodyTokens) {
                            if (bt.type === 'PUNCTUATION' && bt.value === '(') depth++;
                            if (bt.type === 'PUNCTUATION' && bt.value === ')' && depth > 0) depth--;

                            if (bt.type === 'PUNCTUATION' && bt.value === ',' && depth === 0) {
                                if (currentItem.length > 0) {
                                    colItems.push(currentItem);
                                    currentItem = [];
                                }
                                continue;
                            }
                            if (bt.type !== 'COMMENT') {
                                currentItem.push(bt);
                            }
                        }
                        if (currentItem.length > 0) colItems.push(currentItem);

                        for (const itemTokens of colItems) {
                            const nonWs = itemTokens.filter(tok => tok.type !== 'WHITESPACE');
                            if (nonWs.length === 0) continue;

                            const itemStr = nonWs.map(tok => tok.original || tok.value).join(' ');
                            const firstTok = nonWs[0];

                            // Table-level constraint starts with unquoted CONSTRAINT / PRIMARY KEY / UNIQUE / FOREIGN KEY / CHECK / PERIOD
                            const isTableConstraint = !firstTok.quoted &&
                                /^(?:CONSTRAINT\s+(?:[`"\[\]]*[^`"\[\]\s]+[`"\[\]]*\s+))?(?:PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK|INDEX|PERIOD\s+FOR)\b/i.test(itemStr);

                            if (isTableConstraint) {
                                if (/\bPRIMARY\s+KEY\b/i.test(itemStr)) {
                                    const pkMatch = itemStr.match(/PRIMARY\s+KEY(?:\s+(?:CLUSTERED|NONCLUSTERED))?\s*\(([^)]+)\)/i);
                                    if (pkMatch) {
                                        const pkCols = pkMatch[1].split(',').map(s => cleanIdent(s.replace(/\b(?:ASC|DESC)\b/gi, '')));
                                        const isComposite = pkCols.length > 1;
                                        columns.forEach(col => {
                                            if (pkCols.includes(col.name)) {
                                                col.isPK = true;
                                                if (isComposite) col.isCompositePK = true;
                                            }
                                        });
                                    }
                                } else if (/\bUNIQUE\b/i.test(itemStr)) {
                                    const uqMatch = itemStr.match(/UNIQUE(?:\s+(?:CLUSTERED|NONCLUSTERED))?\s*\(([^)]+)\)/i);
                                    if (uqMatch) {
                                        const uqCols = uqMatch[1].split(',').map(s => cleanIdent(s.replace(/\b(?:ASC|DESC)\b/gi, '')));
                                        columns.forEach(col => {
                                            if (uqCols.includes(col.name)) {
                                                col.isUnique = true;
                                            }
                                        });
                                    }
                                }
                                if (/FOREIGN\s+KEY\b/i.test(itemStr) && /REFERENCES\b/i.test(itemStr)) {
                                    const fkMatch = itemStr.match(/FOREIGN\s+KEY\s*(?:\([^)]*\))?\s*\(([^)]+)\)\s*REFERENCES\s+([^(]+)\s*\(([^)]+)\)/i);
                                    if (fkMatch) {
                                        const fkCols = fkMatch[1].split(',').map(s => cleanIdent(s));
                                        const targetTable = cleanIdent(fkMatch[2].split('.').pop());
                                        const targetCols = fkMatch[3].split(',').map(s => cleanIdent(s));

                                        fkCols.forEach((srcColName, idx) => {
                                            const tgtColName = targetCols[idx] || targetCols[0];
                                            columns.forEach(col => {
                                                if (col.name === srcColName) {
                                                    col.isFK = true;
                                                    col.references = `${targetTable}(${tgtColName})`;
                                                }
                                            });
                                        });
                                    }
                                }
                                continue;
                            }

                            // Column Definition
                            const colName = cleanIdent(firstTok.cleanValue || firstTok.original || firstTok.value);
                            if (!colName) continue;
                            if (!firstTok.quoted && ['constraint', 'primary', 'foreign', 'unique', 'check', 'index'].includes(colName)) {
                                continue;
                            }

                            let dataType = 'VARCHAR';
                            let k = 1;
                            if (k < nonWs.length) {
                                // T-SQL computed column: col_name AS (expr) [PERSISTED]
                                if (nonWs[k].type === 'KEYWORD' && nonWs[k].value === 'AS') {
                                    dataType = 'COMPUTED';
                                } else {
                                    // Support schema-qualified UDTs like [dbo].[Flag] or [nvarchar](100)
                                    let baseTypeTok = nonWs[k];
                                    k++;
                                    if (k + 1 < nonWs.length && nonWs[k].value === '.') {
                                        baseTypeTok = nonWs[k + 1];
                                        k += 2;
                                    }
                                    const cleanBaseType = (baseTypeTok.cleanValue || baseTypeTok.original || baseTypeTok.value).replace(/[`"\[\]]/g, '');
                                    let typeParts = [cleanBaseType];

                                    if (k < nonWs.length && nonWs[k].value === '(') {
                                        let pDepth = 0;
                                        while (k < nonWs.length) {
                                            typeParts.push(nonWs[k].value);
                                            if (nonWs[k].value === '(') pDepth++;
                                            if (nonWs[k].value === ')') {
                                                pDepth--;
                                                k++;
                                                if (pDepth === 0) break;
                                                continue;
                                            }
                                            k++;
                                        }
                                    }
                                    dataType = typeParts.join('').toUpperCase();
                                }
                            }

                            const isPK = /\bPRIMARY\s+KEY\b/i.test(itemStr);
                            const isUnique = /\bUNIQUE\b/i.test(itemStr);
                            let isFK = false;
                            let references = null;

                            const inlineRefMatch = itemStr.match(/REFERENCES\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_ ]+?)[`"\[\]]*(?:\s*\([`"\[\]]*([a-zA-Z0-9_ ]+?)[`"\[\]]*\))?(?:\s|$|,)/i);
                            if (inlineRefMatch) {
                                isFK = true;
                                const refTable = cleanIdent(inlineRefMatch[1]);
                                const refCol = inlineRefMatch[2] ? cleanIdent(inlineRefMatch[2]) : colName;
                                references = `${refTable}(${refCol})`;
                            }

                            columns.push({
                                name: colName,
                                type: dataType,
                                isPK: isPK,
                                isUnique: isUnique,
                                isFK: isFK,
                                references: references,
                                isCompositePK: false
                            });
                        }

                        const schemaObj = {
                            name: tableName,
                            fullName: fullName || tableName,
                            columns: columns,
                            rawDDL: rawDDL
                        };

                        if (tableName) schemas[tableName] = schemaObj;
                        if (fullName && fullName !== tableName) schemas[fullName] = schemaObj;

                        i = j + 1;
                        continue;
                    }
                }
            }

            // ALTER TABLE [schema].[table] [WITH CHECK|NOCHECK] ADD [CONSTRAINT ...] PRIMARY KEY / FOREIGN KEY
            if (t.type === 'KEYWORD' && t.value === 'ALTER') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TABLE') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                    let tblParts = [];
                    while (j < tokens.length) {
                        const tok = tokens[j];
                        if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') { j++; continue; }
                        if (tok.type === 'IDENTIFIER' || tok.type === 'KEYWORD') {
                            tblParts.push(tok.cleanValue || tok.original || tok.value);
                            j++;
                            let k = j;
                            while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                            if (k < tokens.length && tokens[k].type === 'OPERATOR' && tokens[k].value === '.') {
                                j = k + 1;
                            } else {
                                break;
                            }
                        } else {
                            break;
                        }
                    }

                    const fullAlterTarget = cleanIdent(tblParts.join('.'));
                    const shortAlterTarget = cleanIdent(tblParts[tblParts.length - 1] || '');
                    const alterTokens = [];
                    while (j < tokens.length && !(tokens[j].type === 'PUNCTUATION' && tokens[j].value === ';')) {
                        if (tokens[j].type === 'KEYWORD' && (tokens[j].value === 'CREATE' || tokens[j].value === 'ALTER' || tokens[j].value === 'GO')) {
                            break;
                        }
                        alterTokens.push(tokens[j]);
                        j++;
                    }

                    const alterStr = alterTokens.filter(tok => tok.type !== 'COMMENT').map(tok => tok.original || tok.value).join('');
                    const schema = schemas[fullAlterTarget] || schemas[shortAlterTarget];

                    if (schema) {
                        const pkMatch = alterStr.match(/ADD\s+(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?PRIMARY\s+KEY\s*(?:CLUSTERED|NONCLUSTERED)?\s*\(([^)]+)\)/i);
                        if (pkMatch) {
                            const cols = pkMatch[1].split(',').map(s => cleanIdent(s.replace(/\b(?:ASC|DESC)\b/gi, '')));
                            const isComposite = cols.length > 1;
                            schema.columns.forEach(c => {
                                if (cols.includes(c.name)) {
                                    c.isPK = true;
                                    if (isComposite) c.isCompositePK = true;
                                }
                            });
                        }

                        const fkMatch = alterStr.match(/ADD\s+(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?FOREIGN\s+KEY\s*(?:CLUSTERED|NONCLUSTERED)?\s*\(([^)]+)\)\s*REFERENCES\s+([^(]+)\s*\(([^)]+)\)/i);
                        if (fkMatch) {
                            const fkCols = fkMatch[1].split(',').map(s => cleanIdent(s));
                            const refTable = cleanIdent(fkMatch[2].split('.').pop());
                            const refCols = fkMatch[3].split(',').map(s => cleanIdent(s));
                            fkCols.forEach((srcColName, idx) => {
                                const targetColName = refCols[idx] || refCols[0];
                                schema.columns.forEach(c => {
                                    if (c.name === srcColName) {
                                        c.isFK = true;
                                        c.references = `${refTable}(${targetColName})`;
                                    }
                                });
                            });
                        }
                    }
                    i = j;
                    continue;
                }
            }

            // CREATE [UNIQUE] [CLUSTERED|NONCLUSTERED] INDEX ... ON table (cols)
            if (t.type === 'KEYWORD' && t.value === 'CREATE') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                let isUnique = false;
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'UNIQUE') {
                    isUnique = true;
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                }
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && (tokens[j].value === 'CLUSTERED' || tokens[j].value === 'NONCLUSTERED')) {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                }
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'INDEX') {
                    const indexTokens = [];
                    while (j < tokens.length && !(tokens[j].type === 'PUNCTUATION' && tokens[j].value === ';')) {
                        if (tokens[j].type === 'KEYWORD' && (tokens[j].value === 'CREATE' || tokens[j].value === 'ALTER' || tokens[j].value === 'GO')) break;
                        indexTokens.push(tokens[j]);
                        j++;
                    }
                    const indexStr = indexTokens.filter(tok => tok.type !== 'COMMENT').map(tok => tok.original || tok.value).join('');
                    const onMatch = indexStr.match(/ON\s+(?:([`"\[\]a-zA-Z0-9_]+)\.)?([`"\[\]a-zA-Z0-9_]+)\s*\(([^)]+)\)/i);
                    if (onMatch && isUnique) {
                        const fullIdxTbl = onMatch[1] ? `${cleanIdent(onMatch[1])}.${cleanIdent(onMatch[2])}` : cleanIdent(onMatch[2]);
                        const shortIdxTbl = cleanIdent(onMatch[2]);
                        const cols = onMatch[3].split(',').map(s => cleanIdent(s.replace(/\b(?:ASC|DESC)\b/gi, '')));
                        const schema = schemas[fullIdxTbl] || schemas[shortIdxTbl];
                        if (schema) {
                            schema.columns.forEach(c => {
                                if (cols.includes(c.name)) {
                                    c.isUnique = true;
                                }
                            });
                        }
                    }
                    i = j;
                    continue;
                }
            }

            i++;
        }

        return schemas;
    },

    // Helper: Parse equality pairs from an ON condition (supports bracketed, quoted, and 3-part names)
    parseJoinConditionPairs(conditionStr) {
        const pairs = [];
        if (!conditionStr || conditionStr === 'Cross / Natural Join' || conditionStr === 'Cross / Comma Join') {
            return pairs;
        }
        const identPat = '(?:\\[[^\\]]+\\]|"[^"]+"|`[^`]+`|[a-zA-Z0-9_#@$]+)';
        const sidePat = `(?:${identPat}\\s*\\.\\s*)?(${identPat})\\s*\\.\\s*(${identPat})`;
        const eqRegex = new RegExp(`${sidePat}\\s*=\\s*${sidePat}`, 'g');
        const clean = (s) => (s || '').replace(/^[`"\[]|[`"\]]$/g, '').replace(/\]\]/g, ']').toLowerCase();

        let m;
        while ((m = eqRegex.exec(conditionStr)) !== null) {
            pairs.push({
                leftAlias: clean(m[1]),
                leftCol: clean(m[2]),
                rightAlias: clean(m[3]),
                rightCol: clean(m[4])
            });
        }
        return pairs;
    },

    // -------------------------------------------------------------------------
    // 4. Scoped Dependency, Subquery, DML & Join Extraction
    // -------------------------------------------------------------------------
    extractDependencies(tokens, blockOwnerName, result, ddlSchemas) {
        let i = 0;
        let parenDepth = 0;

        const findSchema = (tblName, fullRef = null) => {
            if (!ddlSchemas) return null;
            if (fullRef) {
                const cleanFull = fullRef.replace(/[`"\[\]]/g, '').toLowerCase();
                if (ddlSchemas[cleanFull]) return ddlSchemas[cleanFull];
            }
            if (!tblName) return null;
            const clean = tblName.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
            return ddlSchemas[clean] || ddlSchemas[tblName.toLowerCase()] || null;
        };

        const NON_IDENT_CLAUSE_KEYWORDS = new Set([
            'FROM', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL',
            'APPLY', 'PIVOT', 'UNPIVOT', 'ON', 'USING', 'WHERE', 'GROUP', 'ORDER', 'BY',
            'HAVING', 'UNION', 'INTERSECT', 'EXCEPT', 'AS', 'SET', 'VALUES', 'WHEN',
            'MATCHED', 'THEN', 'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'INTO',
            'LIMIT', 'OFFSET', 'OPTION', 'END', 'ELSE'
        ]);

        const getFullIdentifier = (startIndex) => {
            let j = startIndex;
            let parts = [];
            while (j < tokens.length) {
                const t = tokens[j];
                if (t.type === 'WHITESPACE' || t.type === 'COMMENT') { j++; continue; }
                if (t.type === 'IDENTIFIER' || (t.type === 'KEYWORD' && !NON_IDENT_CLAUSE_KEYWORDS.has(t.value))) {
                    parts.push(t.cleanValue || t.original || t.value);
                    j++;
                    let k = j;
                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    if (k < tokens.length && tokens[k].type === 'OPERATOR' && tokens[k].value === '.') {
                        parts.push('.');
                        j = k + 1;
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }
            return { fullIdent: parts.join(''), parts: parts.filter(p => p !== '.'), endIndex: j };
        };

        const skipTableHints = (idx) => {
            let k = idx;
            while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
            if (k < tokens.length && tokens[k].type === 'KEYWORD' && tokens[k].value === 'WITH') {
                let hintIdx = k + 1;
                while (hintIdx < tokens.length && (tokens[hintIdx].type === 'WHITESPACE' || tokens[hintIdx].type === 'COMMENT')) hintIdx++;
                if (hintIdx < tokens.length && tokens[hintIdx].type === 'PUNCTUATION' && tokens[hintIdx].value === '(') {
                    let hDepth = 1;
                    hintIdx++;
                    while (hintIdx < tokens.length && hDepth > 0) {
                        if (tokens[hintIdx].type === 'PUNCTUATION' && tokens[hintIdx].value === '(') hDepth++;
                        if (tokens[hintIdx].type === 'PUNCTUATION' && tokens[hintIdx].value === ')') hDepth--;
                        hintIdx++;
                    }
                    return hintIdx;
                }
            }
            return idx;
        };

        const readOptionalAlias = (idx) => {
            let k = skipTableHints(idx);
            while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
            let hadAs = false;
            if (k < tokens.length && tokens[k].type === 'KEYWORD' && tokens[k].value === 'AS') {
                hadAs = true;
                k++;
                while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
            }
            let alias = null;
            if (k < tokens.length && (tokens[k].type === 'IDENTIFIER' || (hadAs && tokens[k].type === 'KEYWORD'))) {
                const candidate = tokens[k].value.toUpperCase();
                if (hadAs || !NON_IDENT_CLAUSE_KEYWORDS.has(candidate)) {
                    alias = (tokens[k].cleanValue || tokens[k].original || tokens[k].value).replace(/[`"\[\]]/g, '').toLowerCase();
                    k++;
                    // Skip optional derived column list e.g. AS ref(col1, col2)
                    let pIdx = k;
                    while (pIdx < tokens.length && (tokens[pIdx].type === 'WHITESPACE' || tokens[pIdx].type === 'COMMENT')) pIdx++;
                    if (pIdx < tokens.length && tokens[pIdx].type === 'PUNCTUATION' && tokens[pIdx].value === '(') {
                        let d = 1;
                        pIdx++;
                        while (pIdx < tokens.length && d > 0) {
                            if (tokens[pIdx].type === 'PUNCTUATION' && tokens[pIdx].value === '(') d++;
                            if (tokens[pIdx].type === 'PUNCTUATION' && tokens[pIdx].value === ')') d--;
                            pIdx++;
                        }
                        k = pIdx;
                    }
                    k = skipTableHints(k);
                }
            }
            // Handle trailing PIVOT (...) [AS] pvt_alias or UNPIVOT (...) [AS] unpvt_alias
            let pvtIdx = k;
            while (pvtIdx < tokens.length && (tokens[pvtIdx].type === 'WHITESPACE' || tokens[pvtIdx].type === 'COMMENT')) pvtIdx++;
            if (pvtIdx < tokens.length && tokens[pvtIdx].type === 'KEYWORD' && (tokens[pvtIdx].value === 'PIVOT' || tokens[pvtIdx].value === 'UNPIVOT')) {
                pvtIdx++;
                while (pvtIdx < tokens.length && (tokens[pvtIdx].type === 'WHITESPACE' || tokens[pvtIdx].type === 'COMMENT')) pvtIdx++;
                if (pvtIdx < tokens.length && tokens[pvtIdx].type === 'PUNCTUATION' && tokens[pvtIdx].value === '(') {
                    let d = 1;
                    pvtIdx++;
                    while (pvtIdx < tokens.length && d > 0) {
                        if (tokens[pvtIdx].type === 'PUNCTUATION' && tokens[pvtIdx].value === '(') d++;
                        if (tokens[pvtIdx].type === 'PUNCTUATION' && tokens[pvtIdx].value === ')') d--;
                        pvtIdx++;
                    }
                }
                const afterPvt = readOptionalAlias(pvtIdx);
                return { alias: afterPvt.alias || alias, prevAlias: alias, endIndex: afterPvt.endIndex };
            }
            return { alias, prevAlias: null, endIndex: k };
        };

        const registerTableAndFlow = (tableName, fullIdent, alias, flowType = 'Data Flow') => {
            if (!tableName || ['select', 'where', 'group', 'order', 'inner', 'left', 'right', 'outer', 'join', 'union', 'all', 'intersect', 'except', 'apply'].includes(tableName)) {
                return false;
            }
            const isUpstreamCTE = !!result.ctes[tableName] || (result.tables[tableName] && result.tables[tableName].type === 'temp_table');
            if (!isUpstreamCTE && !result.tables[tableName]) {
                const schemaInfo = findSchema(tableName, fullIdent);
                result.tables[tableName] = {
                    name: tableName,
                    type: tableName.startsWith('#') ? 'temp_table' : 'table',
                    columns: schemaInfo ? schemaInfo.columns : [],
                    hasDDL: !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0),
                    rawDDL: schemaInfo ? schemaInfo.rawDDL : null
                };
            }

            const effAlias = alias || tableName;
            result.aliasMap[effAlias] = tableName;
            result.aliasMap[tableName] = tableName;

            if (blockOwnerName && result.tables[blockOwnerName]) {
                if (!result.tables[blockOwnerName].aliasMap) {
                    result.tables[blockOwnerName].aliasMap = {};
                }
                result.tables[blockOwnerName].aliasMap[effAlias] = tableName;
                result.tables[blockOwnerName].aliasMap[tableName] = tableName;
            }

            if (blockOwnerName && tableName !== blockOwnerName) {
                if (result.ctes[blockOwnerName] && !result.ctes[blockOwnerName].dependencies.includes(tableName)) {
                    result.ctes[blockOwnerName].dependencies.push(tableName);
                }
                if (result.tables[blockOwnerName]) {
                    if (!result.tables[blockOwnerName].dependencies) result.tables[blockOwnerName].dependencies = [];
                    if (!result.tables[blockOwnerName].dependencies.includes(tableName)) {
                        result.tables[blockOwnerName].dependencies.push(tableName);
                    }
                }
                if (!result.flows.some(f => f.source === tableName && f.target === blockOwnerName)) {
                    result.flows.push({ source: tableName, target: blockOwnerName, flowType });
                }
            }
            return true;
        };

        const readOnCondition = (idx) => {
            let onIdx = idx;
            while (onIdx < tokens.length && (tokens[onIdx].type === 'WHITESPACE' || tokens[onIdx].type === 'COMMENT')) onIdx++;
            if (onIdx < tokens.length && tokens[onIdx].type === 'KEYWORD' && tokens[onIdx].value === 'ON') {
                onIdx++;
                const condTokens = [];
                let cParenDepth = 0;
                while (onIdx < tokens.length) {
                    const ct = tokens[onIdx];
                    if (ct.type === 'PUNCTUATION' && ct.value === '(') {
                        // Recurse into any subquery inside ON (...)
                        if (cParenDepth === 0) {
                            let subD = 1;
                            let subIdx = onIdx + 1;
                            const subToks = [];
                            while (subIdx < tokens.length && subD > 0) {
                                if (tokens[subIdx].type === 'PUNCTUATION' && tokens[subIdx].value === '(') subD++;
                                if (tokens[subIdx].type === 'PUNCTUATION' && tokens[subIdx].value === ')') {
                                    subD--;
                                    if (subD === 0) break;
                                }
                                subToks.push(tokens[subIdx]);
                                subIdx++;
                            }
                            if (subToks.some(st => st.type === 'KEYWORD' && st.value === 'SELECT')) {
                                this.extractDependencies(subToks, blockOwnerName, result, ddlSchemas);
                            }
                        }
                        cParenDepth++;
                    }
                    if (ct.type === 'PUNCTUATION' && ct.value === ')') {
                        if (cParenDepth === 0) break;
                        cParenDepth--;
                    }
                    if (cParenDepth === 0 && ct.type === 'KEYWORD') {
                        if (['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT', 'APPLY', 'WHEN', 'SET', 'OPTION'].includes(ct.value)) {
                            break;
                        }
                    }
                    if (cParenDepth === 0 && ct.type === 'PUNCTUATION' && ct.value === ';') break;
                    condTokens.push(ct);
                    onIdx++;
                }
                const conditionStr = condTokens.filter(ct => ct.type !== 'COMMENT').map(ct => ct.original || ct.value).join('').trim() || 'Cross / Natural Join';
                return { conditionStr, endIndex: onIdx };
            }
            return { conditionStr: 'Cross / Natural Join', endIndex: idx };
        };

        const resolveJoinLeftTable = (conditionStr, rightTable, fallbackLeft) => {
            let leftTable = fallbackLeft || blockOwnerName;
            const localMap = (blockOwnerName && result.tables[blockOwnerName] && result.tables[blockOwnerName].aliasMap) || result.aliasMap;
            const pairs = this.parseJoinConditionPairs(conditionStr);
            for (const p of pairs) {
                const t1 = localMap[p.leftAlias] || p.leftAlias;
                const t2 = localMap[p.rightAlias] || p.rightAlias;
                if (t1 === rightTable && t2 !== rightTable) return t2;
                if (t2 === rightTable && t1 !== rightTable) return t1;
            }
            return leftTable;
        };

        // Helper: process a parenthesized derived table / APPLY subquery `(SELECT ...) [AS] alias`
        const processDerivedSubquery = (openParenIdx) => {
            let depth = 1;
            let j = openParenIdx + 1;
            const subTokens = [];
            while (j < tokens.length && depth > 0) {
                if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') depth++;
                if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === ')') {
                    depth--;
                    if (depth === 0) {
                        j++;
                        break;
                    }
                }
                subTokens.push(tokens[j]);
                j++;
            }

            const { alias, prevAlias, endIndex } = readOptionalAlias(j);
            const beforeDeps = blockOwnerName && result.tables[blockOwnerName] && result.tables[blockOwnerName].dependencies ?
                result.tables[blockOwnerName].dependencies.slice() :
                [];

            if (subTokens.some(st => st.type === 'KEYWORD' && st.value === 'SELECT')) {
                this.extractDependencies(subTokens, blockOwnerName, result, ddlSchemas);
            }

            const afterDeps = blockOwnerName && result.tables[blockOwnerName] && result.tables[blockOwnerName].dependencies ?
                result.tables[blockOwnerName].dependencies :
                [];
            const newlyAdded = afterDeps.filter(d => !beforeDeps.includes(d));
            const primarySubTable = newlyAdded[0] || afterDeps[afterDeps.length - 1] || null;

            if (primarySubTable) {
                [alias, prevAlias].filter(Boolean).forEach(al => {
                    result.aliasMap[al] = primarySubTable;
                    if (blockOwnerName && result.tables[blockOwnerName]) {
                        if (!result.tables[blockOwnerName].aliasMap) result.tables[blockOwnerName].aliasMap = {};
                        result.tables[blockOwnerName].aliasMap[al] = primarySubTable;
                    }
                });
            }

            return { primarySubTable, endIndex };
        };

        let lastTable = null;

        while (i < tokens.length) {
            const t = tokens[i];

            // Recurse into scalar / WHERE EXISTS / WHERE IN subqueries inside parens without polluting outer lastTable
            if (t.type === 'PUNCTUATION' && t.value === '(') {
                let subD = 1;
                let subIdx = i + 1;
                const subToks = [];
                while (subIdx < tokens.length && subD > 0) {
                    if (tokens[subIdx].type === 'PUNCTUATION' && tokens[subIdx].value === '(') subD++;
                    if (tokens[subIdx].type === 'PUNCTUATION' && tokens[subIdx].value === ')') {
                        subD--;
                        if (subD === 0) break;
                    }
                    subToks.push(tokens[subIdx]);
                    subIdx++;
                }
                if (subToks.some(st => st.type === 'KEYWORD' && (st.value === 'SELECT' || st.value === 'FROM' || st.value === 'UPDATE' || st.value === 'INSERT' || st.value === 'DELETE' || st.value === 'MERGE'))) {
                    this.extractDependencies(subToks, blockOwnerName, result, ddlSchemas);
                }
                i = subIdx + 1;
                continue;
            }

            if (t.type === 'PUNCTUATION' && t.value === ')') {
                if (parenDepth > 0) parenDepth--;
                i++;
                continue;
            }

            // Reset lastTable across UNION / INTERSECT / EXCEPT arms
            if (t.type === 'KEYWORD' && ['UNION', 'INTERSECT', 'EXCEPT'].includes(t.value)) {
                lastTable = null;
                i++;
                continue;
            }

            // -----------------------------------------------------------------
            // DML inside procedure / batch blocks: UPDATE / DELETE / INSERT / MERGE
            // -----------------------------------------------------------------
            if (t.type === 'KEYWORD' && t.value === 'UPDATE') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                // Skip optional TOP (n) [PERCENT]
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TOP') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        let d = 1; j++;
                        while (j < tokens.length && d > 0) {
                            if (tokens[j].value === '(') d++;
                            if (tokens[j].value === ')') d--;
                            j++;
                        }
                    } else if (j < tokens.length && tokens[j].type === 'NUMBER') {
                        j++;
                    }
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'PERCENT') j++;
                }
                const { fullIdent, parts, endIndex } = getFullIdentifier(j);
                if (fullIdent && parts.length > 0) {
                    const updName = parts[parts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                    // Check if updName is merely an alias resolved later by a FROM clause in the same UPDATE
                    const hasFromClause = tokens.slice(endIndex).some(tk => tk.type === 'KEYWORD' && tk.value === 'FROM');
                    if (!hasFromClause || parts.length > 1) {
                        registerTableAndFlow(updName, fullIdent, updName, 'Update Target');
                    }
                    i = endIndex;
                    continue;
                }
            }

            if (t.type === 'KEYWORD' && t.value === 'DELETE') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TOP') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        let d = 1; j++;
                        while (j < tokens.length && d > 0) {
                            if (tokens[j].value === '(') d++;
                            if (tokens[j].value === ')') d--;
                            j++;
                        }
                    } else if (j < tokens.length && tokens[j].type === 'NUMBER') {
                        j++;
                    }
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'PERCENT') j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                }
                // If DELETE FROM ..., let the FROM handler below process it
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'FROM') {
                    i = j;
                    continue;
                }
                // Otherwise DELETE <target_or_alias> [FROM ...] [WHERE ...]
                const { fullIdent, parts, endIndex } = getFullIdentifier(j);
                if (fullIdent && parts.length > 0) {
                    const delName = parts[parts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                    let nextKwIdx = endIndex;
                    while (nextKwIdx < tokens.length && (tokens[nextKwIdx].type === 'WHITESPACE' || tokens[nextKwIdx].type === 'COMMENT')) nextKwIdx++;
                    const followedByFrom = nextKwIdx < tokens.length && tokens[nextKwIdx].type === 'KEYWORD' && tokens[nextKwIdx].value === 'FROM';
                    if (!followedByFrom || parts.length > 1) {
                        registerTableAndFlow(delName, fullIdent, delName, 'Delete Target');
                    }
                    i = endIndex;
                    continue;
                }
            }

            if (t.type === 'KEYWORD' && t.value === 'MERGE') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TOP') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].value === '(') {
                        let d = 1; j++;
                        while (j < tokens.length && d > 0) {
                            if (tokens[j].value === '(') d++;
                            if (tokens[j].value === ')') d--;
                            j++;
                        }
                    } else if (j < tokens.length && tokens[j].type === 'NUMBER') j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'PERCENT') j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                }
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'INTO') j++;
                const tgtInfo = getFullIdentifier(j);
                if (tgtInfo.fullIdent) {
                    const tgtTable = tgtInfo.parts[tgtInfo.parts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                    const tgtAliasInfo = readOptionalAlias(tgtInfo.endIndex);
                    registerTableAndFlow(tgtTable, tgtInfo.fullIdent, tgtAliasInfo.alias || tgtTable, 'Merge Target');

                    let uIdx = tgtAliasInfo.endIndex;
                    while (uIdx < tokens.length && (tokens[uIdx].type === 'WHITESPACE' || tokens[uIdx].type === 'COMMENT')) uIdx++;
                    if (uIdx < tokens.length && tokens[uIdx].type === 'KEYWORD' && tokens[uIdx].value === 'USING') {
                        uIdx++;
                        while (uIdx < tokens.length && (tokens[uIdx].type === 'WHITESPACE' || tokens[uIdx].type === 'COMMENT')) uIdx++;
                        let srcTable = null;
                        let afterUsingIdx = uIdx;
                        if (uIdx < tokens.length && tokens[uIdx].type === 'PUNCTUATION' && tokens[uIdx].value === '(') {
                            const subRes = processDerivedSubquery(uIdx);
                            srcTable = subRes.primarySubTable;
                            afterUsingIdx = subRes.endIndex;
                        } else {
                            const srcInfo = getFullIdentifier(uIdx);
                            if (srcInfo.fullIdent) {
                                srcTable = srcInfo.parts[srcInfo.parts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                                const srcAliasInfo = readOptionalAlias(srcInfo.endIndex);
                                registerTableAndFlow(srcTable, srcInfo.fullIdent, srcAliasInfo.alias || srcTable, 'Merge Source');
                                afterUsingIdx = srcAliasInfo.endIndex;
                            }
                        }
                        const onRes = readOnCondition(afterUsingIdx);
                        if (srcTable && tgtTable && srcTable !== tgtTable) {
                            let hasMergeFlow = false;
                            for (const fl of result.flows) {
                                if (fl.source === srcTable && fl.target === tgtTable) {
                                    hasMergeFlow = true;
                                    break;
                                }
                            }
                            if (!hasMergeFlow) {
                                result.flows.push({ source: srcTable, target: tgtTable, flowType: 'Merge Flow' });
                            }
                            result.joins.push({
                                source: srcTable,
                                target: tgtTable,
                                joinType: 'MERGE USING',
                                condition: onRes.conditionStr,
                                blockOwner: blockOwnerName || tgtTable
                            });
                        }
                        i = onRes.endIndex;
                        continue;
                    }
                }
            }

            // -----------------------------------------------------------------
            // FROM clause
            // -----------------------------------------------------------------
            if (t.type === 'KEYWORD' && t.value === 'FROM') {
                let j = i + 1;
                lastTable = null;

                while (j < tokens.length) {
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j >= tokens.length) break;

                    // Derived table subquery: FROM (SELECT ...) [AS] alias [PIVOT (...) [AS] pvt]
                    if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        const subRes = processDerivedSubquery(j);
                        if (subRes.primarySubTable) {
                            if (lastTable && lastTable !== subRes.primarySubTable) {
                                result.joins.push({
                                    source: lastTable,
                                    target: subRes.primarySubTable,
                                    joinType: 'COMMA JOIN',
                                    condition: 'Cross / Comma Join',
                                    blockOwner: blockOwnerName
                                });
                            }
                            lastTable = subRes.primarySubTable;
                        }
                        j = subRes.endIndex;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === ',') {
                            j++;
                            continue;
                        }
                        break;
                    }

                    const { fullIdent, parts, endIndex } = getFullIdentifier(j);
                    if (!fullIdent || parts.length === 0) break;

                    let tableName = parts[parts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                    let k = endIndex;

                    // Check for TVF call or XML method call: identifier(...)
                    let argCheck = k;
                    while (argCheck < tokens.length && (tokens[argCheck].type === 'WHITESPACE' || tokens[argCheck].type === 'COMMENT')) argCheck++;
                    let isXmlMethod = false;
                    if (argCheck < tokens.length && tokens[argCheck].type === 'PUNCTUATION' && tokens[argCheck].value === '(') {
                        let firstArgIdx = argCheck + 1;
                        while (firstArgIdx < tokens.length && (tokens[firstArgIdx].type === 'WHITESPACE' || tokens[firstArgIdx].type === 'COMMENT')) firstArgIdx++;
                        if (parts.length >= 2 && ['nodes', 'value', 'query', 'exist', 'modify'].includes(tableName) &&
                            firstArgIdx < tokens.length && tokens[firstArgIdx].type === 'STRING') {
                            isXmlMethod = true;
                        }
                        let d = 1;
                        argCheck++;
                        while (argCheck < tokens.length && d > 0) {
                            if (tokens[argCheck].type === 'PUNCTUATION' && tokens[argCheck].value === '(') d++;
                            if (tokens[argCheck].type === 'PUNCTUATION' && tokens[argCheck].value === ')') d--;
                            argCheck++;
                        }
                        k = argCheck;
                    }

                    const aliasInfo = readOptionalAlias(k);
                    k = aliasInfo.endIndex;

                    if (!isXmlMethod) {
                        const registered = registerTableAndFlow(tableName, fullIdent, aliasInfo.alias || tableName, 'Data Flow');
                        if (registered) {
                            if (lastTable && lastTable !== tableName) {
                                result.joins.push({
                                    source: lastTable,
                                    target: tableName,
                                    joinType: 'COMMA JOIN',
                                    condition: 'Cross / Comma Join',
                                    blockOwner: blockOwnerName
                                });
                            }
                            lastTable = tableName;
                        }
                    }

                    j = k;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === ',') {
                        j++;
                        continue;
                    }
                    break;
                }
                i = j;
                continue;
            }

            // -----------------------------------------------------------------
            // JOIN or APPLY
            // -----------------------------------------------------------------
            if (t.type === 'KEYWORD' && (t.value === 'JOIN' || t.value === 'APPLY')) {
                const isApply = (t.value === 'APPLY');

                let joinTypeStr = isApply ? 'CROSS APPLY' : 'INNER JOIN';
                let lookBack = i - 1;
                let modifiers = [];
                while (lookBack >= 0) {
                    const pt = tokens[lookBack];
                    if (pt.type === 'WHITESPACE' || pt.type === 'COMMENT') { lookBack--; continue; }
                    if (pt.type === 'KEYWORD' && ['INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'NATURAL'].includes(pt.value)) {
                        modifiers.unshift(pt.value);
                        lookBack--;
                    } else {
                        break;
                    }
                }
                if (modifiers.length > 0) {
                    joinTypeStr = modifiers.join(' ') + (isApply ? ' APPLY' : ' JOIN');
                }

                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                // Subquery in JOIN / APPLY: JOIN (SELECT ...) b ON ... or OUTER APPLY (SELECT ...) oa
                if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                    const subRes = processDerivedSubquery(j);
                    const onRes = readOnCondition(subRes.endIndex);
                    if (subRes.primarySubTable) {
                        const leftTable = resolveJoinLeftTable(onRes.conditionStr, subRes.primarySubTable, lastTable);
                        if (leftTable && leftTable !== subRes.primarySubTable) {
                            result.joins.push({
                                source: leftTable,
                                target: subRes.primarySubTable,
                                joinType: joinTypeStr,
                                condition: onRes.conditionStr,
                                blockOwner: blockOwnerName
                            });
                        }
                        lastTable = subRes.primarySubTable;
                    }
                    i = onRes.endIndex;
                    continue;
                }

                const { fullIdent, parts, endIndex } = getFullIdentifier(j);
                if (fullIdent && parts.length > 0) {
                    let tableName = parts[parts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                    let k = endIndex;

                    // Check for TVF args or XML .nodes('...') call
                    let argCheck = k;
                    while (argCheck < tokens.length && (tokens[argCheck].type === 'WHITESPACE' || tokens[argCheck].type === 'COMMENT')) argCheck++;
                    let isXmlMethod = false;
                    if (argCheck < tokens.length && tokens[argCheck].type === 'PUNCTUATION' && tokens[argCheck].value === '(') {
                        let firstArgIdx = argCheck + 1;
                        while (firstArgIdx < tokens.length && (tokens[firstArgIdx].type === 'WHITESPACE' || tokens[firstArgIdx].type === 'COMMENT')) firstArgIdx++;
                        if (parts.length >= 2 && ['nodes', 'value', 'query', 'exist', 'modify'].includes(tableName) &&
                            firstArgIdx < tokens.length && tokens[firstArgIdx].type === 'STRING') {
                            isXmlMethod = true;
                        }
                        let d = 1;
                        argCheck++;
                        while (argCheck < tokens.length && d > 0) {
                            if (tokens[argCheck].type === 'PUNCTUATION' && tokens[argCheck].value === '(') d++;
                            if (tokens[argCheck].type === 'PUNCTUATION' && tokens[argCheck].value === ')') d--;
                            argCheck++;
                        }
                        k = argCheck;
                    }

                    const aliasInfo = readOptionalAlias(k);
                    const onRes = readOnCondition(aliasInfo.endIndex);

                    if (!isXmlMethod) {
                        const registered = registerTableAndFlow(
                            tableName,
                            fullIdent,
                            aliasInfo.alias || tableName,
                            isApply ? 'Apply Flow' : 'Data Flow'
                        );
                        if (registered) {
                            const leftTable = resolveJoinLeftTable(onRes.conditionStr, tableName, lastTable);
                            result.joins.push({
                                source: leftTable,
                                target: tableName,
                                joinType: joinTypeStr,
                                condition: onRes.conditionStr,
                                blockOwner: blockOwnerName
                            });
                            lastTable = tableName;
                        }
                    }

                    i = onRes.endIndex;
                    continue;
                }
            }

            i++;
        }
    },

    // -------------------------------------------------------------------------
    // 5. Statement Parsing (CTEs, INSERT, UPDATE, DELETE, MERGE, SELECT INTO, Output)
    // -------------------------------------------------------------------------
    parseStatement(tokens, result, ddlSchemas) {
        let start = 0;
        while (start < tokens.length && (tokens[start].type === 'WHITESPACE' || tokens[start].type === 'COMMENT')) start++;
        if (start >= tokens.length) return;

        // ---------------------------------------------------------------------
        // WITH (Common Table Expressions)
        // ---------------------------------------------------------------------
        if (tokens[start].type === 'KEYWORD' && tokens[start].value === 'WITH') {
            let i = start + 1;
            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;

            if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'RECURSIVE') {
                i++;
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
            }

            while (i < tokens.length) {
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                if (i >= tokens.length) break;

                if (tokens[i].type === 'IDENTIFIER' || (tokens[i].type === 'KEYWORD' && !['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE'].includes(tokens[i].value))) {
                    let cteName = (tokens[i].cleanValue || tokens[i].original || tokens[i].value).replace(/[`"\[\]]/g, '').toLowerCase();
                    i++;
                    while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;

                    let explicitCols = [];
                    if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') {
                        i++;
                        while (i < tokens.length) {
                            const ct = tokens[i];
                            if (ct.type === 'IDENTIFIER' || ct.type === 'KEYWORD') {
                                explicitCols.push({ name: (ct.cleanValue || ct.original || ct.value).replace(/[`"\[\]]/g, '').toLowerCase(), type: 'COL' });
                            }
                            if (ct.type === 'PUNCTUATION' && ct.value === ')') {
                                i++;
                                break;
                            }
                            i++;
                        }
                        while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                    }

                    if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'AS') {
                        i++;
                        while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                        if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') {
                            let parenDepth = 1;
                            let cteStart = i + 1;
                            i++;
                            while (i < tokens.length) {
                                if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') parenDepth++;
                                if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === ')') {
                                    parenDepth--;
                                    if (parenDepth === 0) break;
                                }
                                i++;
                            }

                            let cteBodyTokens = tokens.slice(cteStart, i);
                            let cteSql = cteBodyTokens.map(t => t.original || t.value).join('');
                            const explicitColNames = explicitCols.map(c => c.name);

                            result.ctes[cteName] = {
                                name: cteName,
                                sql: cteSql,
                                columns: explicitCols,
                                explicitColNames: explicitColNames,
                                dependencies: []
                            };

                            result.tables[cteName] = {
                                name: cteName,
                                type: 'cte',
                                columns: explicitCols,
                                explicitColNames: explicitColNames,
                                sql: cteSql,
                                dependencies: []
                            };

                            this.extractDependencies(cteBodyTokens, cteName, result, ddlSchemas);

                            i++;
                            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;

                            if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === ',') {
                                i++;
                                continue;
                            } else {
                                let mainTokens = tokens.slice(i);
                                this.parseStatement(mainTokens, result, ddlSchemas);
                                return;
                            }
                        }
                    }
                }
                break;
            }
        }

        // ---------------------------------------------------------------------
        // INSERT [INTO] [schema].[table] [(cols)] SELECT ... / EXEC ...
        // ---------------------------------------------------------------------
        if (tokens[start].type === 'KEYWORD' && tokens[start].value === 'INSERT') {
            let j = start + 1;
            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'INTO') {
                j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            }

            let targetParts = [];
            while (j < tokens.length) {
                const tok = tokens[j];
                if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') { j++; continue; }
                if (tok.type === 'IDENTIFIER' || tok.type === 'KEYWORD') {
                    targetParts.push(tok.cleanValue || tok.original || tok.value);
                    j++;
                    let k = j;
                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    if (k < tokens.length && tokens[k].type === 'OPERATOR' && tokens[k].value === '.') {
                        j = k + 1;
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }

            const targetTable = (targetParts[targetParts.length - 1] || '').replace(/[`"\[\]]/g, '').toLowerCase();

            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                let d = 1;
                j++;
                while (j < tokens.length && d > 0) {
                    if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') d++;
                    if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === ')') d--;
                    j++;
                }
            }

            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            if (targetTable && j < tokens.length && tokens[j].type === 'KEYWORD' && (tokens[j].value === 'SELECT' || tokens[j].value === 'WITH')) {
                const selectTokens = tokens.slice(j);
                const outputType = targetTable.startsWith('#') ? 'temp_table' : 'table';

                result.tables[targetTable] = {
                    name: targetTable,
                    type: outputType,
                    columns: [],
                    sql: selectTokens.map(t => t.original || t.value).join('')
                };

                this.extractDependencies(selectTokens, targetTable, result, ddlSchemas);
                return;
            }
        }

        // ---------------------------------------------------------------------
        // Top-level UPDATE / DELETE / MERGE statement
        // ---------------------------------------------------------------------
        if (tokens[start].type === 'KEYWORD' && ['UPDATE', 'DELETE', 'MERGE'].includes(tokens[start].value)) {
            const dmlVerb = tokens[start].value;
            if (dmlVerb === 'MERGE') {
                this.extractDependencies(tokens.slice(start), null, result, ddlSchemas);
                return;
            }

            // Resolve actual target table for UPDATE t ... FROM target_tbl t / DELETE t FROM target_tbl t
            let j = start + 1;
            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TOP') {
                j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && tokens[j].value === '(') {
                    let d = 1; j++;
                    while (j < tokens.length && d > 0) {
                        if (tokens[j].value === '(') d++;
                        if (tokens[j].value === ')') d--;
                        j++;
                    }
                } else if (j < tokens.length && tokens[j].type === 'NUMBER') j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'PERCENT') j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            }
            if (dmlVerb === 'DELETE' && j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'FROM') {
                j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            }

            let tgtParts = [];
            while (j < tokens.length) {
                const tok = tokens[j];
                if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') { j++; continue; }
                if (tok.type === 'IDENTIFIER' || (tok.type === 'KEYWORD' && !['SET', 'FROM', 'WHERE'].includes(tok.value))) {
                    tgtParts.push(tok.cleanValue || tok.original || tok.value);
                    j++;
                    let k = j;
                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    if (k < tokens.length && tokens[k].value === '.') { j = k + 1; } else break;
                } else break;
            }

            const rawTarget = (tgtParts[tgtParts.length - 1] || '').replace(/[`"\[\]]/g, '').toLowerCase();
            if (rawTarget) {
                // Probe FROM/JOIN aliases in this statement first to see if rawTarget is a table alias (e.g. UPDATE t ... FROM dbo.target_tbl t)
                const probe = { tables: {}, ctes: result.ctes, joins: [], flows: [], aliasMap: {} };
                this.extractDependencies(tokens.slice(j), null, probe, ddlSchemas);
                const resolvedTarget = probe.aliasMap[rawTarget] || rawTarget;
                const schemaInfo = ddlSchemas && (ddlSchemas[resolvedTarget] || ddlSchemas[tgtParts.join('.').replace(/[`"\[\]]/g, '').toLowerCase()]);

                if (!result.tables[resolvedTarget]) {
                    result.tables[resolvedTarget] = {
                        name: resolvedTarget,
                        type: resolvedTarget.startsWith('#') ? 'temp_table' : 'table',
                        columns: schemaInfo ? schemaInfo.columns : [],
                        hasDDL: !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0),
                        rawDDL: schemaInfo ? schemaInfo.rawDDL : null
                    };
                }
                this.extractDependencies(tokens.slice(j), resolvedTarget, result, ddlSchemas);
                return;
            }
        }

        // ---------------------------------------------------------------------
        // Procedure / Batch Compound Statements (e.g. BEGIN ... END with multiple statements)
        // ---------------------------------------------------------------------
        const hasTopLevelSelect = (() => {
            let d = 0;
            for (let k = start; k < tokens.length; k++) {
                if (tokens[k].type === 'PUNCTUATION' && tokens[k].value === '(') d++;
                if (tokens[k].type === 'PUNCTUATION' && tokens[k].value === ')' && d > 0) d--;
                if (d === 0 && tokens[k].type === 'KEYWORD' && tokens[k].value === 'SELECT') return true;
            }
            return false;
        })();

        if (!hasTopLevelSelect) {
            this.extractDependencies(tokens.slice(start), null, result, ddlSchemas);
            return;
        }

        // ---------------------------------------------------------------------
        // SELECT ... [INTO #temp_table]
        // ---------------------------------------------------------------------
        let intoTable = null;
        let selectTokensWithoutInto = [];
        let inSelect = false;
        let pDepth = 0;

        for (let i = start; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.type === 'PUNCTUATION' && tok.value === '(') pDepth++;
            if (tok.type === 'PUNCTUATION' && tok.value === ')' && pDepth > 0) pDepth--;

            if (pDepth === 0 && tok.type === 'KEYWORD' && tok.value === 'SELECT') inSelect = true;
            if (pDepth === 0 && tok.type === 'KEYWORD' && tok.value === 'FROM') inSelect = false;

            if (inSelect && pDepth === 0 && tok.type === 'KEYWORD' && tok.value === 'INTO') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                let intoParts = [];
                while (j < tokens.length) {
                    const it = tokens[j];
                    if (it.type === 'WHITESPACE' || it.type === 'COMMENT') { j++; continue; }
                    if (it.type === 'IDENTIFIER' || it.type === 'STRING' || (it.type === 'KEYWORD' && it.value !== 'FROM')) {
                        intoParts.push(it.cleanValue || it.original || it.value);
                        j++;
                        let k = j;
                        while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                        if (k < tokens.length && tokens[k].value === '.') { j = k + 1; } else break;
                    } else break;
                }
                if (intoParts.length > 0) {
                    intoTable = intoParts[intoParts.length - 1].replace(/[`"\[\]]/g, '').toLowerCase();
                    i = j - 1;
                    continue;
                }
            }
            selectTokensWithoutInto.push(tok);
        }

        const outputName = intoTable || 'main_query_output';
        const outputType = intoTable ? 'temp_table' : 'output';

        // Always update main_query_output to reflect the final SELECT in a multi-statement script
        if (!result.tables[outputName] || result.tables[outputName].type === 'table' || outputName === 'main_query_output') {
            result.tables[outputName] = {
                name: outputName === 'main_query_output' ? 'Final Query Result' : outputName,
                type: outputType,
                columns: [],
                sql: selectTokensWithoutInto.map(t => t.original || t.value).join(''),
                aliasMap: (result.tables[outputName] && result.tables[outputName].aliasMap) || {}
            };
        }

        this.extractDependencies(selectTokensWithoutInto, outputName, result, ddlSchemas);
    },

    // -------------------------------------------------------------------------
    // 6. Column Extraction & Topological Star Expansion
    // -------------------------------------------------------------------------
    extractSelectColumns(queryStr, result = null, tableName = null) {
        if (!queryStr || !queryStr.trim()) return [];

        const splitUnionArms = (sql) => {
            const arms = [];
            const tokens = this.tokenizeSQL(sql);
            let armTokens = [];
            let depth = 0;

            for (let i = 0; i < tokens.length; i++) {
                const t = tokens[i];
                if (t.type === 'PUNCTUATION' && t.value === '(') depth++;
                if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) depth--;

                if (depth === 0 && t.type === 'KEYWORD' && ['UNION', 'INTERSECT', 'EXCEPT'].includes(t.value)) {
                    if (armTokens.length > 0) {
                        arms.push(armTokens.map(tok => tok.original || tok.value).join(''));
                        armTokens = [];
                    }
                    if (t.value === 'UNION' && i + 1 < tokens.length) {
                        let next = i + 1;
                        while (next < tokens.length && (tokens[next].type === 'WHITESPACE' || tokens[next].type === 'COMMENT')) next++;
                        if (next < tokens.length && tokens[next].type === 'KEYWORD' && tokens[next].value === 'ALL') {
                            i = next;
                        }
                    }
                    continue;
                }
                armTokens.push(t);
            }
            if (armTokens.length > 0) arms.push(armTokens.map(tok => tok.original || tok.value).join(''));
            return arms.length > 0 ? arms : [sql];
        };

        const DISALLOWED_COL_KEYWORDS = new Set([
            'SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'BY', 'HAVING', 'AS',
            'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'APPLY',
            'ON', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'OVER', 'PARTITION',
            'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'DISTINCT', 'TOP', 'INTO',
            'EXISTS', 'BETWEEN', 'LIKE'
        ]);

        const isColNameToken = (tok) => {
            if (!tok) return false;
            if (tok.type === 'IDENTIFIER') return true;
            if (tok.type === 'KEYWORD' && !DISALLOWED_COL_KEYWORDS.has(tok.value)) return true;
            return false;
        };

        const cleanTokName = (tok) => (tok.cleanValue || tok.original || tok.value).replace(/[`"'\[\]]/g, '');

        const extractFromOneSelect = (selectStr) => {
            const cols = [];
            const tokens = this.tokenizeSQL(selectStr);
            let i = 0;

            // Find top-level SELECT (at paren depth 0)
            let scanDepth = 0;
            while (i < tokens.length) {
                if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') scanDepth++;
                if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === ')' && scanDepth > 0) scanDepth--;
                if (scanDepth === 0 && tokens[i].type === 'KEYWORD' && tokens[i].value === 'SELECT') break;
                i++;
            }
            if (i >= tokens.length) return cols;
            i++;

            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
            if (i < tokens.length && tokens[i].type === 'KEYWORD' && (tokens[i].value === 'DISTINCT' || tokens[i].value === 'ALL')) {
                i++;
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
            }

            // Skip TOP (n) [PERCENT] [WITH TIES]
            if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'TOP') {
                i++;
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') {
                    let d = 1;
                    i++;
                    while (i < tokens.length && d > 0) {
                        if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') d++;
                        if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === ')') d--;
                        i++;
                    }
                } else if (i < tokens.length && (tokens[i].type === 'NUMBER' || tokens[i].type === 'IDENTIFIER')) {
                    i++;
                }
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'PERCENT') {
                    i++;
                    while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                }
                if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'WITH') {
                    let next = i + 1;
                    while (next < tokens.length && (tokens[next].type === 'WHITESPACE' || tokens[next].type === 'COMMENT')) next++;
                    if (next < tokens.length && tokens[next].type === 'KEYWORD' && tokens[next].value === 'TIES') {
                        i = next + 1;
                        while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                    }
                }
            }

            // Collect column tokens until depth 0 FROM / WHERE / GROUP / ORDER / INTO
            const colListTokens = [];
            let depth = 0;
            let fromTokenIdx = -1;

            while (i < tokens.length) {
                const t = tokens[i];
                if (t.type === 'PUNCTUATION' && t.value === '(') depth++;
                if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) depth--;

                if (depth === 0 && t.type === 'KEYWORD' && ['FROM', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT'].includes(t.value)) {
                    if (t.value === 'FROM') fromTokenIdx = i;
                    break;
                }
                if (depth === 0 && t.type === 'PUNCTUATION' && t.value === ';') break;
                colListTokens.push(t);
                i++;
            }

            // Split column items by comma at depth 0
            const rawColTokens = [];
            let current = [];
            depth = 0;

            for (const t of colListTokens) {
                if (t.type === 'PUNCTUATION' && t.value === '(') depth++;
                if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) depth--;

                if (depth === 0 && t.type === 'PUNCTUATION' && t.value === ',') {
                    if (current.length > 0) {
                        rawColTokens.push(current);
                        current = [];
                    }
                    continue;
                }
                current.push(t);
            }
            if (current.length > 0) rawColTokens.push(current);

            // Subquery peeling in FROM clause for inline derived tables
            const localSchemas = {};
            if (fromTokenIdx !== -1) {
                let fIdx = fromTokenIdx + 1;
                let fDepth = 0;
                let subTokens = [];
                while (fIdx < tokens.length) {
                    const ft = tokens[fIdx];
                    if (ft.type === 'PUNCTUATION' && ft.value === '(') {
                        if (fDepth === 0) subTokens = [];
                        else subTokens.push(ft);
                        fDepth++;
                    } else if (ft.type === 'PUNCTUATION' && ft.value === ')') {
                        fDepth--;
                        if (fDepth === 0) {
                            const subSql = subTokens.map(tok => tok.original || tok.value).join('');
                            if (/^\s*SELECT\b/i.test(subSql.trim())) {
                                let aIdx = fIdx + 1;
                                while (aIdx < tokens.length && (tokens[aIdx].type === 'WHITESPACE' || tokens[aIdx].type === 'COMMENT')) aIdx++;
                                if (aIdx < tokens.length && tokens[aIdx].type === 'KEYWORD' && tokens[aIdx].value === 'AS') {
                                    aIdx++;
                                    while (aIdx < tokens.length && (tokens[aIdx].type === 'WHITESPACE' || tokens[aIdx].type === 'COMMENT')) aIdx++;
                                }
                                let subAlias = `inline_${Object.keys(localSchemas).length}`;
                                if (aIdx < tokens.length && (tokens[aIdx].type === 'IDENTIFIER' || tokens[aIdx].type === 'KEYWORD')) {
                                    subAlias = cleanTokName(tokens[aIdx]).toLowerCase();
                                }
                                localSchemas[subAlias] = extractFromOneSelect(subSql);
                            }
                        } else {
                            subTokens.push(ft);
                        }
                    } else if (fDepth > 0) {
                        subTokens.push(ft);
                    }
                    fIdx++;
                }
            }

            // Parse each column item
            for (const itemToks of rawColTokens) {
                let nonWs = itemToks.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
                if (nonWs.length === 0) continue;

                // T-SQL leading alias or variable assignment: `col_alias = expr` or `@var = expr`
                let tsqlLeadingAlias = null;
                if (nonWs.length >= 3 &&
                    (isColNameToken(nonWs[0]) || nonWs[0].type === 'STRING') &&
                    nonWs[1].type === 'OPERATOR' && nonWs[1].value === '=') {
                    const rawTarget = cleanTokName(nonWs[0]);
                    tsqlLeadingAlias = rawTarget.startsWith('@') ? rawTarget.replace(/^@+/, '') : rawTarget;
                    nonWs = nonWs.slice(2);
                }

                const itemStr = nonWs.map(t => t.original || t.value).join('');

                // Star expansion (* or [schema.]prefix.*)
                const starMatch = itemStr.match(/^(?:(?:[`"\[\]a-zA-Z0-9_]+\.)*([`"\[\]a-zA-Z0-9_]+)\.)?\*$/);
                if (starMatch && !tsqlLeadingAlias) {
                    const tblPrefix = starMatch[1] ? starMatch[1].replace(/[`"\[\]]/g, '').toLowerCase() : null;
                    if (result && result.tables) {
                        let sourcesToExpand = [];
                        const localAliasMap = (tableName && result.tables[tableName] && result.tables[tableName].aliasMap) || result.aliasMap;

                        if (tblPrefix) {
                            if (localSchemas[tblPrefix]) {
                                sourcesToExpand.push({ alias: tblPrefix, isInline: true, cols: localSchemas[tblPrefix] });
                            } else if (localAliasMap[tblPrefix] && result.tables[localAliasMap[tblPrefix]]) {
                                sourcesToExpand.push({ alias: tblPrefix, isInline: false, cols: result.tables[localAliasMap[tblPrefix]].columns || [] });
                            } else if (result.tables[tblPrefix]) {
                                sourcesToExpand.push({ alias: tblPrefix, isInline: false, cols: result.tables[tblPrefix].columns || [] });
                            }
                        } else {
                            for (const alias in localSchemas) {
                                sourcesToExpand.push({ alias, isInline: true, cols: localSchemas[alias] });
                            }

                            let deps = [];
                            if (tableName && result.tables[tableName] && result.tables[tableName].dependencies && result.tables[tableName].dependencies.length > 0) {
                                deps = result.tables[tableName].dependencies;
                            } else if (tableName && result.ctes[tableName] && result.ctes[tableName].dependencies && result.ctes[tableName].dependencies.length > 0) {
                                deps = result.ctes[tableName].dependencies;
                            } else if (tableName && result.flows) {
                                for (const fl of result.flows) {
                                    if (fl.target === tableName) deps.push(fl.source);
                                }
                            }

                            for (const dep of deps) {
                                if (result.tables[dep]) {
                                    sourcesToExpand.push({ alias: dep, isInline: false, cols: result.tables[dep].columns || [] });
                                } else {
                                    const mapped = localAliasMap[dep];
                                    if (mapped && result.tables[mapped]) {
                                        sourcesToExpand.push({ alias: mapped, isInline: false, cols: result.tables[mapped].columns || [] });
                                    }
                                }
                            }
                        }

                        let expandedCount = 0;
                        if (sourcesToExpand.length > 0) {
                            for (const src of sourcesToExpand) {
                                for (const c of src.cols) {
                                    if (c.name === '*') continue;
                                    expandedCount++;
                                    if (src.isInline) {
                                        cols.push({
                                            name: c.name,
                                            type: c.type || 'COL',
                                            tblPrefix: c.tblPrefix,
                                            srcCol: c.srcCol,
                                            sourceCols: c.sourceCols || [{ tblPrefix: c.tblPrefix, srcCol: c.srcCol }],
                                            srcCols: c.sourceCols || [{ tblPrefix: c.tblPrefix, srcCol: c.srcCol }]
                                        });
                                    } else {
                                        cols.push({
                                            name: c.name,
                                            type: 'COL',
                                            tblPrefix: src.alias,
                                            srcCol: c.name,
                                            sourceCols: [{ tblPrefix: src.alias, srcCol: c.name }],
                                            srcCols: [{ tblPrefix: src.alias, srcCol: c.name }]
                                        });
                                    }
                                }
                            }
                            if (expandedCount > 0) continue;
                        }
                    }

                    cols.push({ name: '*', type: 'COL', tblPrefix: tblPrefix, srcCol: '*', sourceCols: [], srcCols: [] });
                    continue;
                }

                // Simple Column (1-part, 2-part, 3-part, or 4-part): [db.][schema.][tbl.]col [[AS] alias]
                let p = 0;
                const chainParts = [];
                if (isColNameToken(nonWs[p]) && !cleanTokName(nonWs[p]).startsWith('@')) {
                    chainParts.push(cleanTokName(nonWs[p]));
                    p++;
                    while (p + 1 < nonWs.length && nonWs[p].type === 'OPERATOR' && nonWs[p].value === '.' && isColNameToken(nonWs[p + 1])) {
                        chainParts.push(cleanTokName(nonWs[p + 1]));
                        p += 2;
                    }

                    let trailingAlias = null;
                    if (p < nonWs.length && nonWs[p].type === 'KEYWORD' && nonWs[p].value === 'AS') {
                        p++;
                    }
                    if (p < nonWs.length && (isColNameToken(nonWs[p]) || nonWs[p].type === 'STRING')) {
                        trailingAlias = cleanTokName(nonWs[p]);
                        p++;
                    }

                    if (p === nonWs.length && chainParts.length >= 1) {
                        const srcCol = chainParts[chainParts.length - 1].toLowerCase();
                        const tblPrefix = chainParts.length >= 2 ? chainParts[chainParts.length - 2].toLowerCase() : null;
                        const outCol = (tsqlLeadingAlias || trailingAlias || srcCol).toLowerCase();
                        const sourceColsList = [{ tblPrefix, srcCol }];
                        cols.push({
                            name: outCol,
                            type: 'COL',
                            tblPrefix: tblPrefix,
                            srcCol: srcCol,
                            sourceCols: sourceColsList,
                            srcCols: sourceColsList
                        });
                        continue;
                    }
                }

                // Complex Expression: CASE, Window functions, Scalar subqueries, Arithmetic, Casts, etc.
                let exprTokens = nonWs;
                let explicitAlias = tsqlLeadingAlias;

                if (!explicitAlias) {
                    if (nonWs.length >= 2 && nonWs[nonWs.length - 2].type === 'KEYWORD' && nonWs[nonWs.length - 2].value === 'AS') {
                        explicitAlias = cleanTokName(nonWs[nonWs.length - 1]);
                        exprTokens = nonWs.slice(0, nonWs.length - 2);
                    } else if (nonWs.length >= 2 && (nonWs[nonWs.length - 1].type === 'IDENTIFIER' || nonWs[nonWs.length - 1].type === 'STRING')) {
                        const prev = nonWs[nonWs.length - 2];
                        if (prev.value === ')' || prev.type === 'NUMBER' || prev.type === 'IDENTIFIER' || prev.value === 'END') {
                            const lastTok = nonWs[nonWs.length - 1];
                            if (!['ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'END'].includes(lastTok.value.toUpperCase())) {
                                explicitAlias = cleanTokName(lastTok);
                                exprTokens = nonWs.slice(0, nonWs.length - 1);
                            }
                        }
                    }
                }

                const outColName = explicitAlias ? explicitAlias.toLowerCase() : `expr_${cols.length}`;
                const fullExprStr = exprTokens.map(t => t.original || t.value).join(' ');
                let calcType = 'CALC';
                if (/\bOVER\s*\(/i.test(fullExprStr)) calcType = 'WINDOW';
                else if (/\bCASE\b/i.test(fullExprStr)) calcType = 'CONDITIONAL';

                const sourceCols = [];
                const SQL_BUILTIN_FUNCS = new Set([
                    'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'COUNT', 'COUNT_BIG', 'SUM', 'AVG', 'MIN', 'MAX',
                    'COALESCE', 'ISNULL', 'NULLIF', 'IFNULL', 'NVL', 'IIF', 'CHOOSE', 'CAST', 'CONVERT',
                    'TRY_CAST', 'TRY_CONVERT', 'PARSE', 'TRY_PARSE', 'DATEADD', 'DATEDIFF', 'DATEDIFF_BIG',
                    'DATEPART', 'DATENAME', 'DATETRUNC', 'EOMONTH', 'YEAR', 'MONTH', 'DAY', 'GETDATE',
                    'GETUTCDATE', 'SYSDATETIME', 'CURRENT_TIMESTAMP', 'ROUND', 'FLOOR', 'CEILING', 'ABS',
                    'SIGN', 'POWER', 'SQRT', 'CONCAT', 'CONCAT_WS', 'STRING_AGG', 'SUBSTRING', 'LEFT', 'RIGHT',
                    'LEN', 'DATALENGTH', 'LENGTH', 'LOWER', 'UPPER', 'LTRIM', 'RTRIM', 'TRIM', 'FORMAT',
                    'CHARINDEX', 'PATINDEX', 'REPLACE', 'STUFF', 'LEAD', 'LAG', 'FIRST_VALUE', 'LAST_VALUE',
                    'NEWID', 'ISNUMERIC', 'ISDATE', 'OBJECT_ID', 'SCOPE_IDENTITY'
                ]);

                const DATEPART_FUNCS = new Set([
                    'DATEPART', 'DATEDIFF', 'DATEDIFF_BIG', 'DATEADD', 'DATENAME', 'DATETRUNC'
                ]);

                const SQL_DATA_TYPES = new Set([
                    'VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
                    'DECIMAL', 'NUMERIC', 'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY', 'DATE', 'DATETIME', 'DATETIME2',
                    'SMALLDATETIME', 'DATETIMEOFFSET', 'TIME', 'BIT', 'BINARY', 'VARBINARY', 'TEXT', 'NTEXT',
                    'IMAGE', 'XML', 'JSON', 'UNIQUEIDENTIFIER', 'SYSNAME', 'SQL_VARIANT', 'HIERARCHYID',
                    'GEOGRAPHY', 'GEOMETRY'
                ]);

                for (let k = 0; k < exprTokens.length; k++) {
                    const tok = exprTokens[k];

                    // Inside scalar subqueries, skip table names & aliases right after FROM / JOIN / APPLY
                    if (tok.type === 'KEYWORD' && (tok.value === 'FROM' || tok.value === 'JOIN' || tok.value === 'APPLY')) {
                        let s = k + 1;
                        while (s < exprTokens.length && isColNameToken(exprTokens[s])) {
                            s++;
                            if (s < exprTokens.length && exprTokens[s].value === '.') s++;
                            else break;
                        }
                        if (s < exprTokens.length && exprTokens[s].type === 'KEYWORD' && exprTokens[s].value === 'AS') s++;
                        if (s < exprTokens.length && exprTokens[s].type === 'IDENTIFIER') s++;
                        k = s - 1;
                        continue;
                    }

                    // Skip datepart unit specifiers e.g. DATEPART(yyyy, col), DATEDIFF(day, a, b)
                    if (k >= 2 && exprTokens[k - 1].value === '(' &&
                        DATEPART_FUNCS.has((exprTokens[k - 2].value || '').toUpperCase())) {
                        continue;
                    }

                    if (isColNameToken(tok)) {
                        const firstWord = cleanTokName(tok);
                        if (firstWord.startsWith('@')) continue;

                        // Consume full dotted chain e.g. a.col or dbo.orders.col
                        const chain = [firstWord];
                        let endK = k;
                        while (endK + 2 < exprTokens.length && exprTokens[endK + 1].value === '.' && isColNameToken(exprTokens[endK + 2])) {
                            chain.push(cleanTokName(exprTokens[endK + 2]));
                            endK += 2;
                        }

                        // Skip function calls e.g. SUM(...), dbo.ufnCalc(...)
                        if (endK + 1 < exprTokens.length && exprTokens[endK + 1].value === '(') {
                            k = endK;
                            continue;
                        }

                        if (chain.length >= 2) {
                            sourceCols.push({
                                tblPrefix: chain[chain.length - 2].toLowerCase(),
                                srcCol: chain[chain.length - 1].toLowerCase()
                            });
                            k = endK;
                            continue;
                        }

                        // Standalone single-part identifier (only non-keyword identifiers to avoid SQL syntax noise)
                        if (tok.type === 'IDENTIFIER') {
                            const upper = firstWord.toUpperCase();
                            if (SQL_BUILTIN_FUNCS.has(upper) || SQL_DATA_TYPES.has(upper)) continue;
                            if (['ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'NULL', 'IS', 'MAX'].includes(upper)) continue;
                            sourceCols.push({ tblPrefix: null, srcCol: firstWord.toLowerCase() });
                        }
                    }
                }

                cols.push({
                    name: outColName,
                    type: 'EXPR',
                    calcType: calcType,
                    sourceCols: sourceCols,
                    srcCols: sourceCols
                });
            }

            return cols;
        };

        const arms = splitUnionArms(queryStr);
        if (arms.length <= 1) {
            return extractFromOneSelect(queryStr);
        }

        const primaryCols = extractFromOneSelect(arms[0]);

        for (let a = 1; a < arms.length; a++) {
            const armCols = extractFromOneSelect(arms[a]);
            for (let c = 0; c < primaryCols.length && c < armCols.length; c++) {
                const pc = primaryCols[c];
                const ac = armCols[c];

                if (!pc.unionSources) {
                    pc.unionSources = [];
                    if (pc.sourceCols && pc.sourceCols.length > 0) {
                        pc.unionSources.push(...pc.sourceCols);
                    } else if (pc.tblPrefix || pc.srcCol) {
                        pc.unionSources.push({ tblPrefix: pc.tblPrefix, srcCol: pc.srcCol });
                    }
                }

                if (ac) {
                    if (ac.sourceCols && ac.sourceCols.length > 0) {
                        pc.unionSources.push(...ac.sourceCols);
                    } else if (ac.tblPrefix || ac.srcCol) {
                        pc.unionSources.push({ tblPrefix: ac.tblPrefix, srcCol: ac.srcCol });
                    }
                }
            }
        }

        return primaryCols;
    },

    // -------------------------------------------------------------------------
    // 7. Core Parser Entry Point: parseSQL
    // -------------------------------------------------------------------------
    parseSQL(sqlText, ddlSchemas = {}) {
        const result = {
            tables: {},
            ctes: {},
            joins: [],
            flows: [],
            aliasMap: {},
            diagnosticLogs: []
        };

        if (!sqlText || !sqlText.trim()) return result;

        let effectiveDDL = ddlSchemas || {};
        if (/\b(?:CREATE\s+(?:EXTERNAL\s+|GLOBAL\s+|LOCAL\s+|TEMP(?:ORARY)?\s+)?TABLE|ALTER\s+TABLE)\b/i.test(sqlText)) {
            const inlineDDL = this.parseDDL(sqlText);
            effectiveDDL = Object.assign({}, inlineDDL, effectiveDDL);
        }

        const tokens = this.tokenizeSQL(sqlText);
        const statements = this.splitStatements(tokens);

        for (const stmtTokens of statements) {
            this.parseStatement(stmtTokens, result, effectiveDDL);
        }

        // Topological Star Expansion Pass (preserving explicit CTE column aliases when present)
        let hasStar = true;
        let passes = 0;
        while (hasStar && passes < 10) {
            hasStar = false;
            passes++;
            for (const tableName of Object.keys(result.tables)) {
                const table = result.tables[tableName];
                if (table.sql) {
                    const extracted = this.extractSelectColumns(table.sql, result, tableName);
                    if (table.explicitColNames && table.explicitColNames.length > 0) {
                        extracted.forEach((col, idx) => {
                            if (idx < table.explicitColNames.length) {
                                col.name = table.explicitColNames[idx];
                            }
                        });
                    }
                    table.columns = extracted;
                    if (result.ctes[tableName]) {
                        result.ctes[tableName].columns = table.columns;
                    }
                    if (table.columns.some(c => c.name === '*')) {
                        hasStar = true;
                    }
                }
            }
        }

        // Lineage Resolution Pass: resolve tblPrefix -> srcTable using block-scoped aliasMap first
        for (const tableName of Object.keys(result.tables)) {
            const table = result.tables[tableName];
            const localAliasMap = table.aliasMap || result.aliasMap;

            if (table.columns) {
                table.columns.forEach(col => {
                    if (!col.sourceCols && col.srcCols) col.sourceCols = col.srcCols;
                    if (!col.srcCols && col.sourceCols) col.srcCols = col.sourceCols;

                    if (col.tblPrefix) {
                        col.srcTable = localAliasMap[col.tblPrefix.toLowerCase()] || result.aliasMap[col.tblPrefix.toLowerCase()] || col.tblPrefix.toLowerCase();
                    }

                    if (col.sourceCols) {
                        col.sourceCols.forEach(sc => {
                            if (sc.tblPrefix) {
                                sc.srcTable = localAliasMap[sc.tblPrefix.toLowerCase()] || result.aliasMap[sc.tblPrefix.toLowerCase()] || sc.tblPrefix.toLowerCase();
                            }
                        });
                        col.srcTables = col.sourceCols.map(sc => sc.srcTable).filter(Boolean);
                    }

                    if (col.unionSources) {
                        col.unionSources.forEach(us => {
                            if (us.tblPrefix) {
                                us.srcTable = localAliasMap[us.tblPrefix.toLowerCase()] || result.aliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
                            }
                        });
                        if (!col.srcTables) col.srcTables = [];
                        col.srcTables.push(...col.unionSources.map(us => us.srcTable).filter(Boolean));
                        col.srcTables = [...new Set(col.srcTables)];
                    }
                });
            }
        }

        return result;
    },

    // -------------------------------------------------------------------------
    // 8. Bulk Script Processor (Tables, Views, Procedures, Functions, Flows)
    // -------------------------------------------------------------------------
    processBulkScript(statements) {
        const globalRegistry = {
            tables: {},
            views: {},
            procedures: {},
            functions: {},
            flows: [],
            aliasMap: {}
        };

        let ddlTextAcc = '';
        const nonDDLStatements = [];

        statements.forEach(stmt => {
            const cleanStmt = this.stripCommentsSafe(stmt).trim();
            if (!cleanStmt) return;

            const isProgrammableObject = /^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)(?:VIEW|PROC(?:EDURE)?|FUNCTION)\b/i.test(cleanStmt);
            if (!isProgrammableObject && /\b(?:CREATE\s+TABLE|ALTER\s+TABLE|CREATE\s+(?:UNIQUE\s+)?(?:NONCLUSTERED\s+|CLUSTERED\s+)?INDEX)\b/i.test(cleanStmt)) {
                ddlTextAcc += stmt + ';\n';
            } else {
                nonDDLStatements.push(stmt);
            }
        });

        // 1. Parse DDL first: keep full lookup for parseSQL, store deduplicated canonical tables in registry.tables
        const ddlLookup = this.parseDDL(ddlTextAcc);
        const seenSchemaObjs = new Set();
        for (const schemaObj of Object.values(ddlLookup)) {
            if (seenSchemaObjs.has(schemaObj)) continue;
            seenSchemaObjs.add(schemaObj);
            const key = !globalRegistry.tables[schemaObj.name] ? schemaObj.name : (schemaObj.fullName || schemaObj.name);
            globalRegistry.tables[key] = schemaObj;
        }

        const isExternalDependency = (t, ownerName, parsedObj) => {
            if (!t || t === 'main_query_output' || t === ownerName) return false;
            if (t.startsWith('#') || t.startsWith('@')) return false;
            const ent = parsedObj && parsedObj.tables ? parsedObj.tables[t] : null;
            if (ent && (ent.type === 'cte' || ent.type === 'output' || ent.type === 'temp_table')) return false;
            return true;
        };

        // 2. Parse Views, Stored Procedures, Functions, and INSERT...SELECT ETL Flows
        nonDDLStatements.forEach((stmt, stmtIndex) => {
            const cleanStmt = this.stripCommentsSafe(stmt).trim();

            if (/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)VIEW\b/i.test(cleanStmt)) {
                const viewMatch = cleanStmt.match(/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)VIEW\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s+WITH\s+[a-zA-Z0-9_,\s]+)?(?:\s*\([^)]+\))?\s+AS\s+([\s\S]+)/i);
                if (viewMatch) {
                    const viewName = viewMatch[1].toLowerCase();
                    const viewQuery = viewMatch[2];
                    const parsedView = this.parseSQL(viewQuery, ddlLookup);

                    globalRegistry.views[viewName] = {
                        name: viewName,
                        type: 'view',
                        sql: viewQuery,
                        dependencies: [],
                        parsedData: parsedView
                    };

                    Object.keys(parsedView.tables).forEach(t => {
                        if (isExternalDependency(t, viewName, parsedView)) {
                            if (!globalRegistry.views[viewName].dependencies.includes(t)) {
                                globalRegistry.views[viewName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: viewName, flowType: 'View Dependency' });
                        }
                    });
                }
            } else if (/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)PROC(?:EDURE)?\b/i.test(cleanStmt)) {
                const procMatch = cleanStmt.match(/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)PROC(?:EDURE)?\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*([\s\S]+)/i);
                if (procMatch) {
                    const procName = procMatch[1].toLowerCase();
                    const body = procMatch[2];
                    const parsedProc = this.parseSQL(body, ddlLookup);

                    globalRegistry.procedures[procName] = {
                        name: procName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedProc
                    };

                    Object.keys(parsedProc.tables).forEach(t => {
                        if (isExternalDependency(t, procName, parsedProc)) {
                            if (!globalRegistry.procedures[procName].dependencies.includes(t)) {
                                globalRegistry.procedures[procName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: procName, flowType: 'Procedure Dependency' });
                        }
                    });
                }
            } else if (/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)FUNCTION\b/i.test(cleanStmt)) {
                const funcMatch = cleanStmt.match(/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)FUNCTION\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*([\s\S]+)/i);
                if (funcMatch) {
                    const funcName = funcMatch[1].toLowerCase();
                    const body = funcMatch[2];
                    const parsedFunc = this.parseSQL(body, ddlLookup);

                    globalRegistry.functions[funcName] = {
                        name: funcName,
                        type: 'function',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedFunc
                    };

                    Object.keys(parsedFunc.tables).forEach(t => {
                        if (isExternalDependency(t, funcName, parsedFunc)) {
                            if (!globalRegistry.functions[funcName].dependencies.includes(t)) {
                                globalRegistry.functions[funcName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: funcName, flowType: 'Function Dependency' });
                        }
                    });
                }
            } else if (/^(?:;?\s*WITH\s+[\s\S]+?)?\bINSERT\s+INTO\b/i.test(cleanStmt) && /\bSELECT\b/i.test(cleanStmt)) {
                const insertMatch = cleanStmt.match(/\bINSERT\s+INTO\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/i);
                if (insertMatch) {
                    const targetTable = insertMatch[1].toLowerCase();
                    const parsedInsert = this.parseSQL(stmt, ddlLookup);
                    const etlName = `etl_load_${targetTable}_${stmtIndex}`;

                    globalRegistry.procedures[etlName] = {
                        name: etlName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedInsert
                    };

                    Object.keys(parsedInsert.tables).forEach(t => {
                        if (isExternalDependency(t, targetTable, parsedInsert)) {
                            if (!globalRegistry.procedures[etlName].dependencies.includes(t)) {
                                globalRegistry.procedures[etlName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: targetTable, flowType: 'ETL Data Flow' });
                        }
                    });
                }
            }
        });

        return globalRegistry;
    },

    // -------------------------------------------------------------------------
    // 9. Query Columns Extractor for Table Inspector (Block-Alias Scoped)
    // -------------------------------------------------------------------------
    extractQueryColumnsForTable(sqlText, tableName, parsedData) {
        const requiredCols = new Set();
        if (!sqlText || !tableName || !parsedData) return requiredCols;

        const targetTable = tableName.toLowerCase();
        const scanAliasInSQL = (alias, sqlSegment) => {
            if (!alias || !sqlSegment) return;
            const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`(?:\\[\\s*${escapedAlias}\\s*\\]|\\b${escapedAlias})\\s*\\.\\s*(?:\\[([^\\]]+)\\]|([a-zA-Z0-9_]+))`, 'gi');
            let match;
            while ((match = regex.exec(sqlSegment)) !== null) {
                const col = (match[1] || match[2] || '').toLowerCase();
                if (col && col !== '*' && !/^(?:select|from|where|join|on|group|by|order|having|as|limit|offset|left|right|inner|outer|cross)$/i.test(col)) {
                    requiredCols.add(col);
                }
            }
        };

        // 1. Scan each query block using its own scoped aliasMap (preventing cross-CTE alias collisions)
        let scannedAnyScopedBlock = false;
        Object.values(parsedData.tables || {}).forEach(entity => {
            if (entity.sql && entity.aliasMap) {
                const blockAliases = Object.keys(entity.aliasMap).filter(a => entity.aliasMap[a] === targetTable);
                if (blockAliases.length > 0) {
                    scannedAnyScopedBlock = true;
                    const cleanSql = this.stripCommentsSafe(entity.sql);
                    blockAliases.forEach(alias => scanAliasInSQL(alias, cleanSql));
                }
            }
        });

        if (!scannedAnyScopedBlock) {
            const globalAliases = Object.keys(parsedData.aliasMap || {}).filter(a => parsedData.aliasMap[a] === targetTable);
            if (!globalAliases.includes(targetTable)) globalAliases.push(targetTable);
            const cleanFull = this.stripCommentsSafe(sqlText);
            globalAliases.forEach(alias => scanAliasInSQL(alias, cleanFull));
        }

        // 2. Matches via joins (using block-scoped aliasMap + bracket-aware parser)
        if (parsedData.joins) {
            parsedData.joins.forEach(j => {
                if (j.source === targetTable || j.target === targetTable) {
                    const localMap = (j.blockOwner && parsedData.tables[j.blockOwner] && parsedData.tables[j.blockOwner].aliasMap) || parsedData.aliasMap || {};
                    const pairs = this.parseJoinConditionPairs(j.condition);
                    pairs.forEach(p => {
                        if ((localMap[p.leftAlias] || p.leftAlias) === targetTable) requiredCols.add(p.leftCol);
                        if ((localMap[p.rightAlias] || p.rightAlias) === targetTable) requiredCols.add(p.rightCol);
                    });
                }
            });
        }

        // 3. Matches via parsed entity columns & sourceCols
        Object.values(parsedData.tables).forEach(entity => {
            const localMap = entity.aliasMap || parsedData.aliasMap || {};
            if (entity.columns) {
                entity.columns.forEach(col => {
                    if (col.srcTable === targetTable && col.srcCol) {
                        requiredCols.add(col.srcCol.toLowerCase());
                    }
                    if (col.sourceCols) {
                        col.sourceCols.forEach(sc => {
                            const resolved = sc.srcTable || (sc.tblPrefix ? localMap[sc.tblPrefix.toLowerCase()] : null);
                            if (resolved === targetTable && sc.srcCol) {
                                requiredCols.add(sc.srcCol.toLowerCase());
                            }
                        });
                    }
                });
            }
        });

        return requiredCols;
    }
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = SQLMindMapParser;
} else if (typeof window !== 'undefined') {
    window.SQLMindMapParser = SQLMindMapParser;
}
