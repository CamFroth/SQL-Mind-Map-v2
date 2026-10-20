// parser.js - SQL Mind Map Parser Engine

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
            'OFFSET', 'FETCH', 'NEXT', 'TOP', 'DISTINCT', 'ALL', 'INTO', 'AS',
            'WITH', 'RECURSIVE', 'UNION', 'INTERSECT', 'EXCEPT', 'JOIN', 'INNER',
            'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'NATURAL', 'APPLY', 'ON',
            'USING', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'MATCHED', 'VALUES',
            'SET', 'CREATE', 'ALTER', 'DROP', 'TABLE', 'VIEW', 'PROCEDURE', 'PROC',
            'FUNCTION', 'INDEX', 'CONSTRAINT', 'PRIMARY', 'FOREIGN', 'KEY',
            'REFERENCES', 'UNIQUE', 'CHECK', 'DEFAULT', 'IDENTITY', 'CLUSTERED',
            'NONCLUSTERED', 'IF', 'BEGIN', 'END', 'GO', 'EXEC', 'EXECUTE',
            'RETURN', 'RETURNS', 'DECLARE', 'CASE', 'WHEN', 'THEN', 'ELSE',
            'OVER', 'PARTITION', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'LIKE',
            'BETWEEN', 'EXISTS', 'CAST', 'CONVERT', 'COALESCE', 'ROW_NUMBER',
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

            // Block comment (/* ... */)
            if (char === '/' && nextChar === '*') {
                let start = i;
                i += 2;
                while (i < length && !(sqlText[i] === '*' && sqlText[i + 1] === '/')) i++;
                if (i < length) i += 2; // consume */
                tokens.push({ type: 'COMMENT', value: sqlText.substring(start, i), start, end: i });
                continue;
            }

            // String literal: '...' or N'...' with '' escape
            if (char === "'" || ((char === 'N' || char === 'n') && nextChar === "'")) {
                let start = i;
                if (char === 'N' || char === 'n') i++; // consume N prefix
                i++; // consume opening quote
                while (i < length) {
                    if (sqlText[i] === "'") {
                        if (sqlText[i + 1] === "'") {
                            i += 2; // escaped quote ''
                            continue;
                        }
                        i++; // closing quote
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
                        i++; // closing bracket
                        break;
                    }
                    inner += sqlText[i];
                    i++;
                }
                tokens.push({
                    type: 'IDENTIFIER',
                    value: sqlText.substring(start, i),
                    cleanValue: inner,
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
                    start,
                    end: i
                });
                continue;
            }

            // Numbers: integer, decimal, exponential e.g. 100, 3.14, 1e-5
            // But be careful: '.' alone is OPERATOR '.'
            if (/\d/.test(char) || (char === '.' && /\d/.test(nextChar))) {
                let start = i;
                let hasDot = false;
                if (char === '.') {
                    hasDot = true;
                    i++;
                }
                while (i < length && /\d/.test(sqlText[i])) i++;
                if (!hasDot && i < length && sqlText[i] === '.' && /\d/.test(sqlText[i + 1])) {
                    i++; // consume .
                    while (i < length && /\d/.test(sqlText[i])) i++;
                }
                if (i < length && (sqlText[i] === 'e' || sqlText[i] === 'E')) {
                    let ePos = i;
                    i++;
                    if (i < length && (sqlText[i] === '+' || sqlText[i] === '-')) i++;
                    if (i < length && /\d/.test(sqlText[i])) {
                        while (i < length && /\d/.test(sqlText[i])) i++;
                    } else {
                        i = ePos; // rollback exponential if invalid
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
            if (['<>', '!=', '<=', '>=', ':=', '::', '||'].includes(twoChar)) {
                tokens.push({ type: 'OPERATOR', value: twoChar, start: i, end: i + 2 });
                i += 2;
                continue;
            }

            // Identifiers / Keywords / Operators
            const identMatch = sqlText.substring(i).match(/^[a-zA-Z_#@][a-zA-Z0-9_#@]*/);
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
        let inBlockComment = false;
        let parenDepth = 0;
        let beginDepth = 0;
        let caseDepth = 0;

        const len = bulkText.length;
        let i = 0;

        while (i < len) {
            const char = bulkText[i];
            const nextChar = bulkText[i + 1] || '';

            // Handle strings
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

            // Handle bracketed identifiers [O'Brien]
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

            // Handle quoted identifier "table"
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

            // Handle comments
            if (inLineComment) {
                currentStmt += char;
                if (char === '\n') inLineComment = false;
                i++;
                continue;
            }

            if (inBlockComment) {
                currentStmt += char;
                if (char === '*' && nextChar === '/') {
                    currentStmt += '/';
                    i += 2;
                    inBlockComment = false;
                    continue;
                }
                i++;
                continue;
            }

            // Entering comments/strings/brackets
            if (char === '-' && nextChar === '-') {
                inLineComment = true;
                currentStmt += char + nextChar;
                i += 2;
                continue;
            }

            if (char === '/' && nextChar === '*') {
                inBlockComment = true;
                currentStmt += char + nextChar;
                i += 2;
                continue;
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

            // Parentheses depth
            if (char === '(') parenDepth++;
            if (char === ')' && parenDepth > 0) parenDepth--;

            // Check for GO batch separator on its own line
            // Check if at start of line or after newline
            const isStartOfLine = (i === 0 || bulkText[i - 1] === '\n' || bulkText[i - 1] === '\r');
            if (isStartOfLine && (char === 'G' || char === 'g') && (nextChar === 'O' || nextChar === 'o')) {
                // Check if followed by optional whitespace / count then end of line
                let j = i + 2;
                while (j < len && (bulkText[j] === ' ' || bulkText[j] === '\t')) j++;
                // Optional integer repeat count
                while (j < len && /\d/.test(bulkText[j])) j++;
                while (j < len && (bulkText[j] === ' ' || bulkText[j] === '\t')) j++;
                if (j >= len || bulkText[j] === '\r' || bulkText[j] === '\n') {
                    // Valid GO separator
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

            // Track block BEGIN / CASE / END when not in parens
            if (parenDepth === 0) {
                const sub = bulkText.substring(i);
                const wordMatch = sub.match(/^[a-zA-Z_]+/);
                if (wordMatch) {
                    const word = wordMatch[0].toUpperCase();
                    const prevChar = i > 0 ? bulkText[i - 1] : ' ';
                    const isWordBoundaryBefore = /[\s(),;]/.test(prevChar);
                    if (isWordBoundaryBefore) {
                        if (word === 'BEGIN') {
                            beginDepth++;
                        } else if (word === 'CASE') {
                            caseDepth++;
                        } else if (word === 'END') {
                            if (caseDepth > 0) {
                                caseDepth--;
                            } else if (beginDepth > 0) {
                                beginDepth--;
                            }
                        }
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
                if (t.value === 'BEGIN') beginDepth++;
                else if (t.value === 'CASE') caseDepth++;
                else if (t.value === 'END') {
                    if (caseDepth > 0) caseDepth--;
                    else if (beginDepth > 0) beginDepth--;
                }
            }

            if (t.type === 'PUNCTUATION' && t.value === ';' && parenDepth === 0 && beginDepth === 0) {
                if (currentStmt.length > 0) {
                    statements.push(currentStmt);
                    currentStmt = [];
                }
                continue;
            }

            currentStmt.push(t);
        }

        if (currentStmt.length > 0) statements.push(currentStmt);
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

            // -----------------------------------------------------------------
            // CREATE TABLE [IF NOT EXISTS] [schema].[table] ( ... )
            // -----------------------------------------------------------------
            if (t.type === 'KEYWORD' && t.value === 'CREATE') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'TABLE') {
                    j++;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                    // Optional IF NOT EXISTS
                    if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'IF') {
                        j++;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'NOT') j++;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'EXISTS') j++;
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    }

                    // Table Name (may be schema-qualified e.g. [dbo].[orders])
                    let tableNameParts = [];
                    while (j < tokens.length) {
                        const tok = tokens[j];
                        if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') { j++; continue; }
                        if (tok.type === 'IDENTIFIER' || tok.type === 'KEYWORD') {
                            tableNameParts.push(tok.cleanValue || tok.value);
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

                    // Find opening parenthesis of table body
                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        const bodyOpenIndex = j;
                        const ddlStartIndex = t.start;
                        let parenDepth = 1;
                        j++;

                        const bodyTokens = [];
                        while (j < tokens.length) {
                            const bt = tokens[j];
                            if (bt.type === 'PUNCTUATION' && bt.value === '(') parenDepth++;
                            if (bt.type === 'PUNCTUATION' && bt.value === ')') {
                                parenDepth--;
                                if (parenDepth === 0) {
                                    // Found matching closing paren
                                    break;
                                }
                            }
                            bodyTokens.push(bt);
                            j++;
                        }

                        const ddlEndIndex = (j < tokens.length) ? tokens[j].end : ddlText.length;
                        const rawDDL = ddlText.substring(ddlStartIndex, ddlEndIndex);

                        // Parse columns and table constraints from bodyTokens
                        const columns = [];
                        const colItems = [];
                        let currentItem = [];
                        let depth = 0;

                        for (const bt of bodyTokens) {
                            if (bt.type === 'PUNCTUATION' && bt.value === '(') depth++;
                            if (bt.type === 'PUNCTUATION' && bt.value === ')') depth--;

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

                        // Process each item (column definition or table constraint)
                        for (const itemTokens of colItems) {
                            // Trim leading/trailing whitespace
                            const nonWs = itemTokens.filter(tok => tok.type !== 'WHITESPACE');
                            if (nonWs.length === 0) continue;

                            const itemStr = nonWs.map(tok => tok.original || tok.value).join(' ');

                            // Check table-level constraint:
                            // Starts with CONSTRAINT <name> PRIMARY KEY / UNIQUE / FOREIGN KEY / CHECK
                            // or PRIMARY KEY ( ... ) or UNIQUE ( ... ) or FOREIGN KEY ( ... )
                            const isTableConstraint = /^(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?(?:PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK)\b/i.test(itemStr);

                            if (isTableConstraint) {
                                // Table-level PRIMARY KEY
                                if (/\bPRIMARY\s+KEY\b/i.test(itemStr)) {
                                    const pkMatch = itemStr.match(/\(([^)]+)\)/);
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
                                    const uqMatch = itemStr.match(/\(([^)]+)\)/);
                                    if (uqMatch) {
                                        const uqCols = uqMatch[1].split(',').map(s => cleanIdent(s.replace(/\b(?:ASC|DESC)\b/gi, '')));
                                        columns.forEach(col => {
                                            if (uqCols.includes(col.name)) {
                                                col.isUnique = true;
                                            }
                                        });
                                    }
                                }
                                // Table-level FOREIGN KEY (col1, col2) REFERENCES target (col1, col2)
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

                            // Otherwise, it's a Column Definition
                            // First token is column name
                            const colNameTok = nonWs[0];
                            const colName = cleanIdent(colNameTok.cleanValue || colNameTok.value);
                            if (!colName || ['constraint', 'primary', 'foreign', 'unique', 'check', 'index', 'key'].includes(colName)) {
                                continue;
                            }

                            // Second token onwards is data type + inline constraints
                            let dataType = 'VARCHAR';
                            let k = 1;
                            if (k < nonWs.length) {
                                let typeParts = [nonWs[k].value];
                                k++;
                                // Check if data type has parens e.g. VARCHAR(50) or DECIMAL(10, 2)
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

                            // Inline constraints
                            const isPK = /\bPRIMARY\s+KEY\b/i.test(itemStr);
                            const isUnique = /\bUNIQUE\b/i.test(itemStr);
                            let isFK = false;
                            let references = null;

                            const inlineRefMatch = itemStr.match(/REFERENCES\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\))?/i);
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

            // -----------------------------------------------------------------
            // ALTER TABLE [table] ADD CONSTRAINT ... PRIMARY KEY / FOREIGN KEY
            // -----------------------------------------------------------------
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
                            tblParts.push(tok.cleanValue || tok.value);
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

                    const targetTable = cleanIdent(tblParts[tblParts.length - 1] || '');
                    // Read rest of ALTER TABLE until semicolon
                    const alterTokens = [];
                    while (j < tokens.length && !(tokens[j].type === 'PUNCTUATION' && tokens[j].value === ';')) {
                        alterTokens.push(tokens[j]);
                        j++;
                    }

                    const alterStr = alterTokens.map(tok => tok.original || tok.value).join(' ');
                    const schema = schemas[targetTable];

                    if (schema) {
                        // Check PRIMARY KEY
                        const pkMatch = alterStr.match(/ADD\s+(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?PRIMARY\s+KEY\s*(?:CLUSTERED\s+|NONCLUSTERED\s+)?\(([^)]+)\)/i);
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

                        // Check FOREIGN KEY
                        const fkMatch = alterStr.match(/ADD\s+(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?FOREIGN\s+KEY\s*(?:CLUSTERED\s+|NONCLUSTERED\s+)?\(([^)]+)\)\s*REFERENCES\s+([^(]+)\s*\(([^)]+)\)/i);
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

            // -----------------------------------------------------------------
            // CREATE [UNIQUE] [CLUSTERED|NONCLUSTERED] INDEX ... ON table (cols)
            // -----------------------------------------------------------------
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
                    // Read index statement until semicolon
                    const indexTokens = [];
                    while (j < tokens.length && !(tokens[j].type === 'PUNCTUATION' && tokens[j].value === ';')) {
                        indexTokens.push(tokens[j]);
                        j++;
                    }
                    const indexStr = indexTokens.map(tok => tok.original || tok.value).join(' ');
                    const onMatch = indexStr.match(/ON\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\(([^)]+)\)/i);
                    if (onMatch && isUnique) {
                        const targetTable = cleanIdent(onMatch[1]);
                        const cols = onMatch[2].split(',').map(s => cleanIdent(s.replace(/\b(?:ASC|DESC)\b/gi, '')));
                        const isComposite = cols.length > 1;
                        const schema = schemas[targetTable];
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

    // -------------------------------------------------------------------------
    // 4. Dependency & Join Extraction
    // -------------------------------------------------------------------------
    extractDependencies(tokens, blockOwnerName, result, ddlSchemas) {
        let i = 0;

        const findSchema = (tblName) => {
            if (!tblName || !ddlSchemas) return null;
            const clean = tblName.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
            return ddlSchemas[clean] || ddlSchemas[tblName.toLowerCase()] || null;
        };

        const getFullIdentifier = (startIndex) => {
            let j = startIndex;
            let parts = [];
            while (j < tokens.length) {
                const t = tokens[j];
                if (t.type === 'WHITESPACE' || t.type === 'COMMENT') { j++; continue; }
                if (t.type === 'IDENTIFIER' || (t.type === 'KEYWORD' && !['FROM', 'JOIN', 'WHERE', 'GROUP', 'ORDER', 'BY', 'HAVING', 'ON', 'AS'].includes(t.value))) {
                    parts.push(t.cleanValue || t.value);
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
            return { fullIdent: parts.join(''), endIndex: j };
        };

        let lastTable = null;

        while (i < tokens.length) {
            const t = tokens[i];

            // -----------------------------------------------------------------
            // FROM clause
            // -----------------------------------------------------------------
            if (t.type === 'KEYWORD' && t.value === 'FROM') {
                // Check if this FROM is inside a function call like EXTRACT(YEAR FROM date) or TRIM(FROM str)
                let isFunctionFrom = false;
                let lookBack = i - 1;
                let pDepth = 0;
                while (lookBack >= 0) {
                    const pt = tokens[lookBack];
                    if (pt.type === 'PUNCTUATION' && pt.value === ')') pDepth++;
                    if (pt.type === 'PUNCTUATION' && pt.value === '(') {
                        if (pDepth === 0) {
                            // Find the token before '('
                            let fnIdx = lookBack - 1;
                            while (fnIdx >= 0 && (tokens[fnIdx].type === 'WHITESPACE' || tokens[fnIdx].type === 'COMMENT')) fnIdx--;
                            if (fnIdx >= 0 && (tokens[fnIdx].type === 'IDENTIFIER' || tokens[fnIdx].type === 'KEYWORD')) {
                                const fnName = tokens[fnIdx].value.toUpperCase();
                                if (['EXTRACT', 'TRIM', 'SUBSTRING', 'OVER'].includes(fnName)) {
                                    isFunctionFrom = true;
                                }
                            }
                            break;
                        } else {
                            pDepth--;
                        }
                    }
                    lookBack--;
                }

                if (isFunctionFrom) {
                    i++;
                    continue;
                }

                // Parse table sources in FROM (supports comma-separated joins: FROM t1 a, t2 b)
                let j = i + 1;
                while (j < tokens.length) {
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j >= tokens.length) break;

                    // If it's a subquery: FROM (SELECT ...) AS alias
                    if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                        // Skip subquery parens
                        let depth = 1;
                        j++;
                        while (j < tokens.length && depth > 0) {
                            if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') depth++;
                            if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === ')') depth--;
                            j++;
                        }
                        // Optional alias
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'AS') {
                            j++;
                            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        }
                        if (j < tokens.length && (tokens[j].type === 'IDENTIFIER' || tokens[j].type === 'KEYWORD')) {
                            j++;
                        }
                        // Check if comma follows
                        while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                        if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === ',') {
                            j++;
                            continue;
                        }
                        break;
                    }

                    const { fullIdent, endIndex } = getFullIdentifier(j);
                    if (!fullIdent) break;

                    let tableName = fullIdent.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                    let alias = tableName;
                    let k = endIndex;

                    // Check for optional AS alias or table hint
                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    
                    // Table hint e.g. WITH (NOLOCK)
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
                            k = hintIdx;
                            while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                        }
                    }

                    if (k < tokens.length && tokens[k].type === 'KEYWORD' && tokens[k].value === 'AS') {
                        k++;
                        while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    }

                    if (k < tokens.length && (tokens[k].type === 'IDENTIFIER' || tokens[k].type === 'KEYWORD')) {
                        const candidate = tokens[k].value.toUpperCase();
                        // Ignore non-alias keywords
                        if (!['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'ON', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT', 'WITH', 'LIMIT', 'OFFSET'].includes(candidate)) {
                            alias = tokens[k].cleanValue ? tokens[k].cleanValue.toLowerCase() : tokens[k].value.replace(/[`"\[\]]/g, '').toLowerCase();
                            k++;
                            // Check table hint after alias e.g. FROM tbl a WITH (NOLOCK)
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
                                    k = hintIdx;
                                }
                            }
                        }
                    }

                    // Register Table
                    if (!['select', 'where', 'group', 'order', 'inner', 'left', 'right', 'outer', 'join', 'union', 'all', 'intersect', 'except', 'apply'].includes(tableName)) {
                        const isUpstreamCTE = !!result.ctes[tableName] || (result.tables[tableName] && result.tables[tableName].type === 'temp_table');
                        if (!isUpstreamCTE && !result.tables[tableName]) {
                            const schemaInfo = findSchema(tableName);
                            result.tables[tableName] = {
                                name: tableName,
                                type: 'table',
                                columns: schemaInfo ? schemaInfo.columns : [],
                                hasDDL: !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0),
                                rawDDL: schemaInfo ? schemaInfo.rawDDL : null
                            };
                        }

                        result.aliasMap[alias] = tableName;
                        result.aliasMap[tableName] = tableName;

                        if (blockOwnerName && result.tables[blockOwnerName]) {
                            if (!result.tables[blockOwnerName].aliasMap) {
                                result.tables[blockOwnerName].aliasMap = {};
                            }
                            result.tables[blockOwnerName].aliasMap[alias] = tableName;
                            result.tables[blockOwnerName].aliasMap[tableName] = tableName;
                        }

                        if (blockOwnerName) {
                            if (result.ctes[blockOwnerName]) {
                                if (!result.ctes[blockOwnerName].dependencies.includes(tableName)) {
                                    result.ctes[blockOwnerName].dependencies.push(tableName);
                                }
                            }
                            if (result.tables[blockOwnerName]) {
                                if (!result.tables[blockOwnerName].dependencies) result.tables[blockOwnerName].dependencies = [];
                                if (!result.tables[blockOwnerName].dependencies.includes(tableName)) {
                                    result.tables[blockOwnerName].dependencies.push(tableName);
                                }
                            }
                            if (!result.flows.some(f => f.source === tableName && f.target === blockOwnerName)) {
                                result.flows.push({ source: tableName, target: blockOwnerName, flowType: 'Data Flow' });
                            }
                        }

                        // Comma join handling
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

                    j = k;
                    while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                    if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === ',') {
                        j++; // next table in comma join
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

                // Determine Join Type by looking back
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

                // If subquery in JOIN / APPLY
                if (j < tokens.length && tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') {
                    let depth = 1;
                    j++;
                    while (j < tokens.length && depth > 0) {
                        if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === '(') depth++;
                        if (tokens[j].type === 'PUNCTUATION' && tokens[j].value === ')') depth--;
                        j++;
                    }
                    i = j;
                    continue;
                }

                const { fullIdent, endIndex } = getFullIdentifier(j);
                if (fullIdent) {
                    let tableName = fullIdent.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                    let alias = tableName;
                    let k = endIndex;

                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;

                    // Table hint e.g. WITH (NOLOCK)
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
                            k = hintIdx;
                            while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                        }
                    }

                    if (k < tokens.length && tokens[k].type === 'KEYWORD' && tokens[k].value === 'AS') {
                        k++;
                        while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    }

                    if (k < tokens.length && (tokens[k].type === 'IDENTIFIER' || tokens[k].type === 'KEYWORD')) {
                        const candidate = tokens[k].value.toUpperCase();
                        if (!['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'ON', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT', 'WITH', 'LIMIT', 'OFFSET'].includes(candidate)) {
                            alias = tokens[k].cleanValue ? tokens[k].cleanValue.toLowerCase() : tokens[k].value.replace(/[`"\[\]]/g, '').toLowerCase();
                            k++;
                            // Table hint after alias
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
                                    k = hintIdx;
                                }
                            }
                        }
                    }

                    // Check for ON condition
                    let conditionStr = 'Cross / Natural Join';
                    let onIdx = k;
                    while (onIdx < tokens.length && (tokens[onIdx].type === 'WHITESPACE' || tokens[onIdx].type === 'COMMENT')) onIdx++;

                    if (onIdx < tokens.length && tokens[onIdx].type === 'KEYWORD' && tokens[onIdx].value === 'ON') {
                        onIdx++;
                        const condTokens = [];
                        let cParenDepth = 0;
                        while (onIdx < tokens.length) {
                            const ct = tokens[onIdx];
                            if (ct.type === 'PUNCTUATION' && ct.value === '(') cParenDepth++;
                            if (ct.type === 'PUNCTUATION' && ct.value === ')') {
                                if (cParenDepth === 0) break;
                                cParenDepth--;
                            }
                            if (cParenDepth === 0 && ct.type === 'KEYWORD') {
                                if (['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT', 'APPLY'].includes(ct.value)) {
                                    break;
                                }
                            }
                            if (cParenDepth === 0 && ct.type === 'PUNCTUATION' && ct.value === ';') break;
                            condTokens.push(ct);
                            onIdx++;
                        }
                        conditionStr = condTokens.map(ct => ct.original || ct.value).join('').trim() || 'Cross / Natural Join';
                        k = onIdx;
                    }

                    // Register Table
                    if (!['select', 'where', 'group', 'order', 'inner', 'left', 'right', 'outer', 'join', 'union', 'all', 'intersect', 'except', 'apply'].includes(tableName)) {
                        const isUpstreamCTE = !!result.ctes[tableName] || (result.tables[tableName] && result.tables[tableName].type === 'temp_table');
                        if (!isUpstreamCTE && !result.tables[tableName]) {
                            const schemaInfo = findSchema(tableName);
                            result.tables[tableName] = {
                                name: tableName,
                                type: 'table',
                                columns: schemaInfo ? schemaInfo.columns : [],
                                hasDDL: !!(schemaInfo && schemaInfo.columns && schemaInfo.columns.length > 0),
                                rawDDL: schemaInfo ? schemaInfo.rawDDL : null
                            };
                        }

                        result.aliasMap[alias] = tableName;
                        result.aliasMap[tableName] = tableName;

                        if (blockOwnerName && result.tables[blockOwnerName]) {
                            if (!result.tables[blockOwnerName].aliasMap) {
                                result.tables[blockOwnerName].aliasMap = {};
                            }
                            result.tables[blockOwnerName].aliasMap[alias] = tableName;
                            result.tables[blockOwnerName].aliasMap[tableName] = tableName;
                        }

                        if (blockOwnerName) {
                            if (result.ctes[blockOwnerName]) {
                                if (!result.ctes[blockOwnerName].dependencies.includes(tableName)) {
                                    result.ctes[blockOwnerName].dependencies.push(tableName);
                                }
                            }
                            if (result.tables[blockOwnerName]) {
                                if (!result.tables[blockOwnerName].dependencies) result.tables[blockOwnerName].dependencies = [];
                                if (!result.tables[blockOwnerName].dependencies.includes(tableName)) {
                                    result.tables[blockOwnerName].dependencies.push(tableName);
                                }
                            }
                            if (!result.flows.some(f => f.source === tableName && f.target === blockOwnerName)) {
                                result.flows.push({ source: tableName, target: blockOwnerName, flowType: isApply ? 'Apply Flow' : 'Data Flow' });
                            }
                        }

                        // Determine left table of the join from condition aliases or lastTable
                        let leftTable = lastTable || blockOwnerName;
                        if (conditionStr && conditionStr !== 'Cross / Natural Join') {
                            const condMatch = conditionStr.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/);
                            if (condMatch) {
                                const a1 = condMatch[1].toLowerCase();
                                const a2 = condMatch[3].toLowerCase();
                                const localMap = (blockOwnerName && result.tables[blockOwnerName] && result.tables[blockOwnerName].aliasMap) || result.aliasMap;
                                const t1 = localMap[a1] || a1;
                                const t2 = localMap[a2] || a2;
                                if (t1 === tableName && t2 !== tableName) {
                                    leftTable = t2;
                                } else if (t2 === tableName && t1 !== tableName) {
                                    leftTable = t1;
                                }
                            }
                        }

                        result.joins.push({
                            source: leftTable,
                            target: tableName,
                            joinType: joinTypeStr,
                            condition: conditionStr,
                            blockOwner: blockOwnerName
                        });

                        lastTable = tableName;
                    }

                    i = k;
                    continue;
                }
            }

            i++;
        }
    },

    // -------------------------------------------------------------------------
    // 5. Statement Parsing (CTEs, INSERT INTO, SELECT INTO, Output)
    // -------------------------------------------------------------------------
    parseStatement(tokens, result, ddlSchemas) {
        let start = 0;
        while (start < tokens.length && (tokens[start].type === 'WHITESPACE' || tokens[start].type === 'COMMENT')) start++;
        if (start >= tokens.length) return;

        // ---------------------------------------------------------------------
        // Check for WITH (Common Table Expressions)
        // ---------------------------------------------------------------------
        if (tokens[start].type === 'KEYWORD' && tokens[start].value === 'WITH') {
            let i = start + 1;
            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;

            // Optional RECURSIVE
            if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'RECURSIVE') {
                i++;
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
            }

            while (i < tokens.length) {
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                if (i >= tokens.length) break;

                // CTE Name
                if (tokens[i].type === 'IDENTIFIER') {
                    let cteName = (tokens[i].cleanValue || tokens[i].value).replace(/[`"\[\]]/g, '').toLowerCase();
                    i++;
                    while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;

                    // Optional explicit column list: cte_name (col1, col2, ...)
                    let explicitCols = [];
                    if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') {
                        i++;
                        while (i < tokens.length) {
                            const ct = tokens[i];
                            if (ct.type === 'IDENTIFIER' || ct.type === 'KEYWORD') {
                                explicitCols.push({ name: (ct.cleanValue || ct.value).replace(/[`"\[\]]/g, '').toLowerCase(), type: 'COL' });
                            }
                            if (ct.type === 'PUNCTUATION' && ct.value === ')') {
                                i++;
                                break;
                            }
                            i++;
                        }
                        while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                    }

                    // Next must be AS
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

                            result.ctes[cteName] = {
                                name: cteName,
                                sql: cteSql,
                                columns: explicitCols,
                                dependencies: []
                            };

                            result.tables[cteName] = {
                                name: cteName,
                                type: 'cte',
                                columns: explicitCols,
                                sql: cteSql,
                                dependencies: []
                            };

                            this.extractDependencies(cteBodyTokens, cteName, result, ddlSchemas);

                            i++; // consume ')'
                            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;

                            if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === ',') {
                                i++; // Next CTE in chain
                                continue;
                            } else {
                                // End of WITH block: rest is the main query of this statement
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
        // Check for INSERT INTO [schema].[table] (cols) SELECT ...
        // ---------------------------------------------------------------------
        if (tokens[start].type === 'KEYWORD' && tokens[start].value === 'INSERT') {
            let j = start + 1;
            while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
            if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'INTO') {
                j++;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;

                // Read target table name
                let targetParts = [];
                while (j < tokens.length) {
                    const tok = tokens[j];
                    if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') { j++; continue; }
                    if (tok.type === 'IDENTIFIER' || tok.type === 'KEYWORD') {
                        targetParts.push(tok.cleanValue || tok.value);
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

                // Skip optional insert column list (col1, col2, ...)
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

                // Check for subsequent SELECT query
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && tokens[j].type === 'KEYWORD' && tokens[j].value === 'SELECT') {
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
        }

        // ---------------------------------------------------------------------
        // Check for SELECT ... INTO #temp_table
        // ---------------------------------------------------------------------
        let intoTable = null;
        let selectTokensWithoutInto = [];

        let inSelect = false;
        for (let i = start; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.type === 'KEYWORD' && tok.value === 'SELECT') inSelect = true;

            if (inSelect && tok.type === 'KEYWORD' && tok.value === 'INTO') {
                // Peek next token for into table name
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && (tokens[j].type === 'IDENTIFIER' || tokens[j].type === 'STRING')) {
                    intoTable = (tokens[j].cleanValue || tokens[j].value).replace(/[`"\[\]]/g, '').toLowerCase();
                    i = j; // skip INTO and table name
                    continue;
                }
            }
            selectTokensWithoutInto.push(tok);
        }

        const outputName = intoTable || 'main_query_output';
        const outputType = intoTable ? 'temp_table' : 'output';

        if (!result.tables[outputName] || result.tables[outputName].type === 'table') {
            result.tables[outputName] = {
                name: outputName === 'main_query_output' ? 'Final Query Result' : outputName,
                type: outputType,
                columns: [],
                sql: selectTokensWithoutInto.map(t => t.original || t.value).join('')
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
                    // If UNION ALL, skip ALL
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

        const extractFromOneSelect = (selectStr) => {
            const cols = [];
            const tokens = this.tokenizeSQL(selectStr);
            let i = 0;

            // Find top-level SELECT
            while (i < tokens.length && !(tokens[i].type === 'KEYWORD' && tokens[i].value === 'SELECT')) i++;
            if (i >= tokens.length) return cols;
            i++; // skip SELECT

            // Skip DISTINCT or ALL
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
                } else if (i < tokens.length && tokens[i].type === 'NUMBER') {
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

            // Collect column tokens until depth 0 FROM (ignoring EXTRACT/TRIM FROM)
            const colListTokens = [];
            let depth = 0;
            let fromTokenIdx = -1;

            while (i < tokens.length) {
                const t = tokens[i];
                if (t.type === 'PUNCTUATION' && t.value === '(') depth++;
                if (t.type === 'PUNCTUATION' && t.value === ')' && depth > 0) depth--;

                if (depth === 0 && t.type === 'KEYWORD' && t.value === 'FROM') {
                    fromTokenIdx = i;
                    break;
                }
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
                                    subAlias = (tokens[aIdx].cleanValue || tokens[aIdx].value).replace(/[`"\[\]]/g, '').toLowerCase();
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
                const nonWs = itemToks.filter(t => t.type !== 'WHITESPACE' && t.type !== 'COMMENT');
                if (nonWs.length === 0) continue;

                const itemStr = nonWs.map(t => t.original || t.value).join('');

                // -------------------------------------------------------------
                // Star expansion (* or prefix.*)
                // -------------------------------------------------------------
                const starMatch = itemStr.match(/^(?:([a-zA-Z0-9_]+)\.)?\*$/);
                if (starMatch) {
                    const tblPrefix = starMatch[1] ? starMatch[1].toLowerCase() : null;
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
                            // Expand ALL sources
                            for (const alias in localSchemas) {
                                sourcesToExpand.push({ alias, isInline: true, cols: localSchemas[alias] });
                            }

                            let deps = [];
                            if (tableName && result.tables[tableName] && result.tables[tableName].dependencies && result.tables[tableName].dependencies.length > 0) {
                                deps = result.tables[tableName].dependencies;
                            } else if (tableName && result.ctes[tableName] && result.ctes[tableName].dependencies && result.ctes[tableName].dependencies.length > 0) {
                                deps = result.ctes[tableName].dependencies;
                            } else if (tableName && result.flows) {
                                deps = result.flows.filter(f => f.target === tableName).map(f => f.source);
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
                                        const colObj = {
                                            name: c.name,
                                            type: c.type || 'COL',
                                            tblPrefix: c.tblPrefix,
                                            srcCol: c.srcCol,
                                            sourceCols: c.sourceCols || [{ tblPrefix: c.tblPrefix, srcCol: c.srcCol }],
                                            srcCols: c.sourceCols || [{ tblPrefix: c.tblPrefix, srcCol: c.srcCol }]
                                        };
                                        cols.push(colObj);
                                    } else {
                                        const colObj = {
                                            name: c.name,
                                            type: 'COL',
                                            tblPrefix: src.alias,
                                            srcCol: c.name,
                                            sourceCols: [{ tblPrefix: src.alias, srcCol: c.name }],
                                            srcCols: [{ tblPrefix: src.alias, srcCol: c.name }]
                                        };
                                        cols.push(colObj);
                                    }
                                }
                            }
                            if (expandedCount > 0) continue;
                        }
                    }

                    // Fallback to literal *
                    cols.push({ name: '*', type: 'COL', tblPrefix: tblPrefix, srcCol: '*', sourceCols: [], srcCols: [] });
                    continue;
                }

                // -------------------------------------------------------------
                // Simple Column: [tbl.]col [[AS] alias]
                // -------------------------------------------------------------
                // Check if simple identifier or dotted identifier: e.g. [first_name], t.[Name], o.id AS order_id
                let isSimple = false;
                let tblPrefix = null;
                let srcCol = null;
                let outCol = null;

                // Pattern: IDENTIFIER (optional . IDENTIFIER) (optional AS IDENTIFIER)
                let p = 0;
                let firstIdent = null;
                let secondIdent = null;
                let aliasIdent = null;

                if (nonWs[p].type === 'IDENTIFIER') {
                    firstIdent = nonWs[p].cleanValue || nonWs[p].value.replace(/[`"\[\]]/g, '');
                    p++;
                    if (p < nonWs.length && nonWs[p].type === 'OPERATOR' && nonWs[p].value === '.') {
                        p++;
                        if (p < nonWs.length && nonWs[p].type === 'IDENTIFIER') {
                            secondIdent = nonWs[p].cleanValue || nonWs[p].value.replace(/[`"\[\]]/g, '');
                            p++;
                        }
                    }

                    if (p < nonWs.length && nonWs[p].type === 'KEYWORD' && nonWs[p].value === 'AS') {
                        p++;
                    }

                    if (p < nonWs.length && (nonWs[p].type === 'IDENTIFIER' || nonWs[p].type === 'STRING')) {
                        aliasIdent = nonWs[p].cleanValue || nonWs[p].value.replace(/[`"'\[\]]/g, '');
                        p++;
                    }

                    if (p === nonWs.length) {
                        isSimple = true;
                        if (secondIdent) {
                            tblPrefix = firstIdent.toLowerCase();
                            srcCol = secondIdent.toLowerCase();
                            outCol = (aliasIdent || secondIdent).toLowerCase();
                        } else {
                            tblPrefix = null;
                            srcCol = firstIdent.toLowerCase();
                            outCol = (aliasIdent || firstIdent).toLowerCase();
                        }
                    }
                }

                if (isSimple && srcCol) {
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

                // -------------------------------------------------------------
                // Complex Expression: CASE, Window functions, Arithmetic, etc.
                // -------------------------------------------------------------
                // Check for explicit AS alias at the end of the expression
                let exprTokens = nonWs;
                let explicitAlias = null;

                // Look for AS <alias> at the end
                if (nonWs.length >= 2 && nonWs[nonWs.length - 2].type === 'KEYWORD' && nonWs[nonWs.length - 2].value === 'AS') {
                    const lastTok = nonWs[nonWs.length - 1];
                    explicitAlias = lastTok.cleanValue || lastTok.value.replace(/[`"'\[\]]/g, '');
                    exprTokens = nonWs.slice(0, nonWs.length - 2);
                } else if (nonWs.length >= 2 && (nonWs[nonWs.length - 1].type === 'IDENTIFIER' || nonWs[nonWs.length - 1].type === 'STRING')) {
                    // Check if last token is an implicit alias (preceded by closing paren or expression)
                    const prev = nonWs[nonWs.length - 2];
                    if (prev.value === ')' || prev.type === 'NUMBER' || prev.type === 'IDENTIFIER' || prev.value === 'END') {
                        const lastTok = nonWs[nonWs.length - 1];
                        // Ensure it's not a keyword or operator
                        if (!['ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'END'].includes(lastTok.value.toUpperCase())) {
                            explicitAlias = lastTok.cleanValue || lastTok.value.replace(/[`"'\[\]]/g, '');
                            exprTokens = nonWs.slice(0, nonWs.length - 1);
                        }
                    }
                }

                const outColName = explicitAlias ? explicitAlias.toLowerCase() : `expr_${cols.length}`;

                const fullExprStr = exprTokens.map(t => t.original || t.value).join(' ');
                let calcType = 'CALC';
                if (/\bOVER\s*\(/i.test(fullExprStr)) calcType = 'WINDOW';
                else if (/\bCASE\s+WHEN\b/i.test(fullExprStr)) calcType = 'CONDITIONAL';

                // Extract underlying column identifiers from the expression tokens
                const sourceCols = [];
                const SQL_BUILTIN_FUNCS = new Set([
                    'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX',
                    'COALESCE', 'ISNULL', 'NULLIF', 'IFNULL', 'NVL', 'CAST', 'CONVERT', 'TRY_CAST',
                    'DATEADD', 'DATEDIFF', 'DATEPART', 'DATENAME', 'YEAR', 'MONTH', 'DAY', 'GETDATE',
                    'CURRENT_TIMESTAMP', 'ROUND', 'FLOOR', 'CEILING', 'ABS', 'SIGN', 'CONCAT', 'SUBSTRING',
                    'LEFT', 'RIGHT', 'LEN', 'LENGTH', 'LOWER', 'UPPER', 'LTRIM', 'RTRIM', 'TRIM',
                    'CHARINDEX', 'PATINDEX', 'REPLACE', 'STUFF', 'LEAD', 'LAG', 'FIRST_VALUE', 'LAST_VALUE'
                ]);

                const SQL_DATA_TYPES = new Set([
                    'VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT',
                    'DECIMAL', 'NUMERIC', 'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY', 'DATE', 'DATETIME', 'DATETIME2',
                    'TIME', 'BIT', 'BINARY', 'VARBINARY', 'TEXT', 'NTEXT', 'IMAGE', 'XML', 'JSON'
                ]);

                for (let k = 0; k < exprTokens.length; k++) {
                    const tok = exprTokens[k];
                    if (tok.type === 'IDENTIFIER') {
                        const word = (tok.cleanValue || tok.value).replace(/[`"\[\]]/g, '');
                        const upper = word.toUpperCase();

                        // Check if preceded by '.' (meaning it is a column with tblPrefix)
                        if (k >= 2 && exprTokens[k - 1].value === '.' && exprTokens[k - 2].type === 'IDENTIFIER') {
                            // Already handled when processing the prefix
                            continue;
                        }

                        // Check if followed by '.' -> tblPrefix.srcCol
                        if (k + 2 < exprTokens.length && exprTokens[k + 1].value === '.' && exprTokens[k + 2].type === 'IDENTIFIER') {
                            const pfx = word.toLowerCase();
                            const sc = (exprTokens[k + 2].cleanValue || exprTokens[k + 2].value).replace(/[`"\[\]]/g, '').toLowerCase();
                            sourceCols.push({ tblPrefix: pfx, srcCol: sc });
                            k += 2;
                            continue;
                        }

                        // Standalone identifier: check if it's a function call (followed by '(')
                        if (k + 1 < exprTokens.length && exprTokens[k + 1].value === '(') {
                            continue; // function name e.g. SUM(...)
                        }

                        // Ignore SQL functions, data types, and keywords
                        if (SQL_BUILTIN_FUNCS.has(upper) || SQL_DATA_TYPES.has(upper)) continue;
                        if (['ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'NULL', 'IS'].includes(upper)) continue;

                        sourceCols.push({ tblPrefix: null, srcCol: word.toLowerCase() });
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

        // Primary arm sets baseline columns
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

        const tokens = this.tokenizeSQL(sqlText);
        const statements = this.splitStatements(tokens);

        for (const stmtTokens of statements) {
            this.parseStatement(stmtTokens, result, ddlSchemas);
        }

        // Topological Star Expansion Pass: loop until all '*' are expanded or max 10 passes
        let hasStar = true;
        let passes = 0;
        while (hasStar && passes < 10) {
            hasStar = false;
            passes++;
            for (const tableName of Object.keys(result.tables)) {
                const table = result.tables[tableName];
                if (table.sql) {
                        table.columns = this.extractSelectColumns(table.sql, result, tableName);
                        if (result.ctes[tableName]) {
                            result.ctes[tableName].columns = table.columns;
                        }
                        if (table.columns.some(c => c.name === '*')) {
                            hasStar = true;
                        }
                    }
                }
            }

        // Lineage Resolution Pass: resolve tblPrefix -> srcTable, populate srcTables, sourceCols & srcCols
        for (const tableName of Object.keys(result.tables)) {
            const table = result.tables[tableName];
            const localAliasMap = table.aliasMap || result.aliasMap;

            if (table.columns) {
                table.columns.forEach(col => {
                    // Normalize both sourceCols and srcCols properties
                    if (!col.sourceCols && col.srcCols) col.sourceCols = col.srcCols;
                    if (!col.srcCols && col.sourceCols) col.srcCols = col.sourceCols;

                    if (col.tblPrefix) {
                        col.srcTable = localAliasMap[col.tblPrefix.toLowerCase()] || col.tblPrefix.toLowerCase();
                    }

                    if (col.sourceCols) {
                        col.sourceCols.forEach(sc => {
                            if (sc.tblPrefix) {
                                sc.srcTable = localAliasMap[sc.tblPrefix.toLowerCase()] || sc.tblPrefix.toLowerCase();
                            }
                        });
                        col.srcTables = col.sourceCols.map(sc => sc.srcTable).filter(Boolean);
                    }

                    if (col.unionSources) {
                        col.unionSources.forEach(us => {
                            if (us.tblPrefix) {
                                us.srcTable = localAliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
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
            const cleanStmt = stmt.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
            if (/^CREATE\s+TABLE/i.test(cleanStmt) || /^ALTER\s+TABLE/i.test(cleanStmt) || /^CREATE\s+UNIQUE\s+(?:NONCLUSTERED\s+|CLUSTERED\s+)?INDEX/i.test(cleanStmt)) {
                ddlTextAcc += stmt + ';\n';
            } else {
                nonDDLStatements.push(stmt);
            }
        });

        // 1. Parse DDL first to establish schemas
        globalRegistry.tables = this.parseDDL(ddlTextAcc);

        // 2. Parse Views, Stored Procedures, Functions, and ETL Flows
        nonDDLStatements.forEach((stmt, stmtIndex) => {
            const cleanStmt = stmt.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();

            // -----------------------------------------------------------------
            // CREATE [OR ALTER] VIEW [schema].[view] [WITH SCHEMABINDING] [(cols)] AS ...
            // -----------------------------------------------------------------
            if (/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)VIEW\b/i.test(cleanStmt)) {
                const viewMatch = cleanStmt.match(/(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)VIEW\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s+WITH\s+[a-zA-Z0-9_]+)?(?:\s*\([^)]+\))?\s+AS\s+([\s\S]+)/i);
                if (viewMatch) {
                    const viewName = viewMatch[1].toLowerCase();
                    const viewQuery = viewMatch[2];

                    const parsedView = this.parseSQL(viewQuery, globalRegistry.tables);

                    globalRegistry.views[viewName] = {
                        name: viewName,
                        type: 'view',
                        sql: viewQuery,
                        dependencies: [],
                        parsedData: parsedView
                    };

                    Object.keys(parsedView.tables).forEach(t => {
                        if (t !== 'main_query_output' && t !== viewName) {
                            if (!globalRegistry.views[viewName].dependencies.includes(t)) {
                                globalRegistry.views[viewName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: viewName, flowType: 'View Dependency' });
                        }
                    });
                }
            }
            // -----------------------------------------------------------------
            // CREATE [OR ALTER] PROCEDURE / PROC [schema].[proc] ...
            // -----------------------------------------------------------------
            else if (/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)PROC(?:EDURE)?\b/i.test(cleanStmt)) {
                const procMatch = cleanStmt.match(/(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)PROC(?:EDURE)?\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*([\s\S]+)/i);
                if (procMatch) {
                    const procName = procMatch[1].toLowerCase();
                    const body = procMatch[2];

                    const parsedProc = this.parseSQL(body, globalRegistry.tables);

                    globalRegistry.procedures[procName] = {
                        name: procName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedProc
                    };

                    // Dependencies from parsedProc tables (excluding internal outputs/temp tables)
                    Object.keys(parsedProc.tables).forEach(t => {
                        if (t !== 'main_query_output' && t !== procName && !t.startsWith('#')) {
                            if (!globalRegistry.procedures[procName].dependencies.includes(t)) {
                                globalRegistry.procedures[procName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: procName, flowType: 'Procedure Dependency' });
                        }
                    });
                }
            }
            // -----------------------------------------------------------------
            // CREATE [OR ALTER] FUNCTION [schema].[func] ...
            // -----------------------------------------------------------------
            else if (/^(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)FUNCTION\b/i.test(cleanStmt)) {
                const funcMatch = cleanStmt.match(/(?:CREATE\s+OR\s+ALTER\s+|CREATE\s+|ALTER\s+)FUNCTION\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*([\s\S]+)/i);
                if (funcMatch) {
                    const funcName = funcMatch[1].toLowerCase();
                    const body = funcMatch[2];

                    const parsedFunc = this.parseSQL(body, globalRegistry.tables);

                    globalRegistry.functions[funcName] = {
                        name: funcName,
                        type: 'function',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedFunc
                    };

                    Object.keys(parsedFunc.tables).forEach(t => {
                        if (t !== 'main_query_output' && t !== funcName && !t.startsWith('#')) {
                            if (!globalRegistry.functions[funcName].dependencies.includes(t)) {
                                globalRegistry.functions[funcName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: funcName, flowType: 'Function Dependency' });
                        }
                    });
                }
            }
            // -----------------------------------------------------------------
            // INSERT INTO [schema].[table] ... SELECT ... (ETL steps)
            // -----------------------------------------------------------------
            else if (/^(?:WITH\s+[\s\S]+?)?INSERT\s+INTO\b/i.test(cleanStmt)) {
                const insertMatch = cleanStmt.match(/INSERT\s+INTO\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s*\([^)]+\))?\s+([\s\S]+)/i);
                if (insertMatch) {
                    const targetTable = insertMatch[1].toLowerCase();
                    const insertQuery = insertMatch[2];

                    const parsedInsert = this.parseSQL(insertQuery, globalRegistry.tables);
                    const etlName = `etl_load_${targetTable}_${stmtIndex}`;

                    globalRegistry.procedures[etlName] = {
                        name: etlName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedInsert
                    };

                    Object.keys(parsedInsert.tables).forEach(t => {
                        if (t !== 'main_query_output' && t !== targetTable) {
                            globalRegistry.procedures[etlName].dependencies.push(t);
                            globalRegistry.flows.push({ source: t, target: targetTable, flowType: 'ETL Data Flow' });
                        }
                    });
                }
            }
        });

        return globalRegistry;
    },

    // -------------------------------------------------------------------------
    // 9. Query Columns Extractor for Table Inspector
    // -------------------------------------------------------------------------
    extractQueryColumnsForTable(sqlText, tableName, parsedData) {
        const requiredCols = new Set();
        if (!sqlText || !tableName || !parsedData) return requiredCols;

        const targetTable = tableName.toLowerCase();
        const aliases = Object.keys(parsedData.aliasMap).filter(a => parsedData.aliasMap[a] === targetTable);
        if (!aliases.includes(targetTable)) aliases.push(targetTable);

        let fullSQL = sqlText;
        if (parsedData.ctes) {
            Object.values(parsedData.ctes).forEach(cte => {
                fullSQL += ' ' + (cte.sql || '');
            });
        }

        // 1. Matches via alias.column
        aliases.forEach(alias => {
            const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`\\b${escapedAlias}\\.([a-zA-Z0-9_]+)\\b`, 'gi');
            let match;
            while ((match = regex.exec(fullSQL)) !== null) {
                const col = match[1].toLowerCase();
                if (col !== '*' && !/^(?:select|from|where|join|on|group|by|order|having|as|limit|offset|left|right|inner|outer|cross)$/i.test(col)) {
                    requiredCols.add(col);
                }
            }
        });

        // 2. Matches via joins
        if (parsedData.joins) {
            parsedData.joins.forEach(j => {
                if (j.source === targetTable || j.target === targetTable) {
                    const condMatch = j.condition.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)\s*=\s*([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/);
                    if (condMatch) {
                        const a1 = condMatch[1].toLowerCase(), c1 = condMatch[2].toLowerCase();
                        const a2 = condMatch[3].toLowerCase(), c2 = condMatch[4].toLowerCase();
                        if (aliases.includes(a1)) requiredCols.add(c1);
                        if (aliases.includes(a2)) requiredCols.add(c2);
                    }
                }
            });
        }

        // 3. Matches via parsed entity columns & sourceCols
        Object.values(parsedData.tables).forEach(entity => {
            if (entity.columns) {
                entity.columns.forEach(col => {
                    if (col.srcTable === targetTable && col.srcCol) {
                        requiredCols.add(col.srcCol.toLowerCase());
                    }
                    if (col.sourceCols) {
                        col.sourceCols.forEach(sc => {
                            if (sc.srcTable === targetTable && sc.srcCol) {
                                requiredCols.add(sc.srcCol.toLowerCase());
                            } else if (sc.tblPrefix && aliases.includes(sc.tblPrefix.toLowerCase()) && sc.srcCol) {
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

// If in Node environment (for testing)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = SQLMindMapParser;
} else if (typeof window !== 'undefined') {
    window.SQLMindMapParser = SQLMindMapParser;
}
