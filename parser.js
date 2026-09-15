// parser.js

const SQLMindMapParser = {
    splitBulkScript(bulkText) {
        const statements = [];
        let currentStmt = '';
        let inString = false;
        let inComment = false;
        let inBlockComment = false;

        for (let i = 0; i < bulkText.length; i++) {
            const char = bulkText[i];
            const nextChar = bulkText[i + 1] || '';

            if (inString) {
                currentStmt += char;
                if (char === "'") inString = false;
                continue;
            }
            if (inComment) {
                currentStmt += char;
                if (char === '\n') inComment = false;
                continue;
            }
            if (inBlockComment) {
                currentStmt += char;
                if (char === '*' && nextChar === '/') {
                    currentStmt += '/';
                    i++;
                    inBlockComment = false;
                }
                continue;
            }

            if (char === "'") {
                inString = true;
                currentStmt += char;
            } else if (char === '-' && nextChar === '-') {
                inComment = true;
                currentStmt += char;
            } else if (char === '/' && nextChar === '*') {
                inBlockComment = true;
                currentStmt += char;
            } else if (char === ';') {
                if (currentStmt.trim()) statements.push(currentStmt.trim());
                currentStmt = '';
            } else {
                currentStmt += char;
                if (currentStmt.endsWith('\nGO\n') || currentStmt.endsWith('\nGO\r\n')) {
                    const stmt = currentStmt.substring(0, currentStmt.lastIndexOf('GO')).trim();
                    if (stmt) statements.push(stmt);
                    currentStmt = '';
                }
            }
        }
        if (currentStmt.trim()) statements.push(currentStmt.trim());
        return statements;
    },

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
            if (/^CREATE\s+TABLE/i.test(cleanStmt) || /^ALTER\s+TABLE/i.test(cleanStmt) || /^CREATE\s+UNIQUE\s+(?:NONCLUSTERED\s+)?INDEX/i.test(cleanStmt)) {
                ddlTextAcc += stmt + ';\n';
            } else {
                nonDDLStatements.push(stmt);
            }
        });

        globalRegistry.tables = this.parseDDL(ddlTextAcc);

        nonDDLStatements.forEach(stmt => {
            const cleanStmt = stmt.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
            if (/^CREATE\s+VIEW/i.test(cleanStmt)) {
                const viewMatch = cleanStmt.match(/CREATE\s+VIEW\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s+AS\s+([\s\S]+)/i);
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
                        if (t !== 'main_query_output') {
                            if (!globalRegistry.views[viewName].dependencies.includes(t)) {
                                globalRegistry.views[viewName].dependencies.push(t);
                            }
                            globalRegistry.flows.push({ source: t, target: viewName, flowType: 'View Dependency' });
                        }
                    });
                }
            } else if (/^CREATE\s+PROCEDURE/i.test(cleanStmt) || /^CREATE\s+PROC\b/i.test(cleanStmt)) {
                const procMatch = cleanStmt.match(/CREATE\s+PROC(?:EDURE)?\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*([\s\S]+)/i);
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
                    
                    const deps = new Set();
                    const fromRegex = /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/gi;
                    let match;
                    while ((match = fromRegex.exec(body)) !== null) {
                        const dep = match[1].toLowerCase();
                        if (!['select', 'insert', 'update', 'delete', 'where', 'set', 'values'].includes(dep)) {
                            deps.add(dep);
                        }
                    }
                    deps.forEach(dep => {
                        globalRegistry.procedures[procName].dependencies.push(dep);
                        globalRegistry.flows.push({ source: dep, target: procName, flowType: 'Procedure Dependency' });
                    });
                }
            } else if (/^INSERT\s+INTO/i.test(cleanStmt)) {
                const insertMatch = cleanStmt.match(/INSERT\s+INTO\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*(?:\s*\([^)]+\))?\s+(SELECT\s+[\s\S]+)/i);
                if (insertMatch) {
                    const targetTable = insertMatch[1].toLowerCase();
                    const insertQuery = insertMatch[2];
                    
                    const parsedInsert = this.parseSQL(insertQuery, globalRegistry.tables);
                    const etlName = `etl_load_${targetTable}`;
                    
                    globalRegistry.procedures[etlName] = {
                        name: etlName,
                        type: 'procedure',
                        sql: stmt,
                        dependencies: [],
                        parsedData: parsedInsert
                    };
                    
                    Object.keys(parsedInsert.tables).forEach(t => {
                        if (t !== 'main_query_output') {
                            globalRegistry.procedures[etlName].dependencies.push(t);
                            globalRegistry.flows.push({ source: t, target: targetTable, flowType: 'ETL Data Flow' });
                        }
                    });
                }
            }
        });

        return globalRegistry;
    },

    // 1. Tokenizer
    tokenizeSQL(sqlText) {
        const tokens = [];
        let i = 0;
        const length = sqlText.length;

        while (i < length) {
            const char = sqlText[i];
            
            // Whitespace
            if (/\s/.test(char)) {
                let start = i;
                while (i < length && /\s/.test(sqlText[i])) i++;
                tokens.push({ type: 'WHITESPACE', value: sqlText.substring(start, i) });
                continue;
            }

            // Line comment
            if (char === '-' && sqlText[i + 1] === '-') {
                let start = i;
                while (i < length && sqlText[i] !== '\n') i++;
                tokens.push({ type: 'COMMENT', value: sqlText.substring(start, i) });
                continue;
            }

            // Block comment
            if (char === '/' && sqlText[i + 1] === '*') {
                let start = i;
                i += 2;
                while (i < length && !(sqlText[i] === '*' && sqlText[i + 1] === '/')) i++;
                i += 2; // consume */
                tokens.push({ type: 'COMMENT', value: sqlText.substring(start, i) });
                continue;
            }

            // String literal (single quotes)
            if (char === "'") {
                let start = i;
                i++;
                while (i < length) {
                    if (sqlText[i] === "'") {
                        if (sqlText[i + 1] === "'") { i += 2; continue; } // escaped quote
                        i++;
                        break;
                    }
                    i++;
                }
                tokens.push({ type: 'STRING', value: sqlText.substring(start, i) });
                continue;
            }

            // Bracketed Identifier [dbo].[Table]
            if (char === '[') {
                let start = i;
                i++;
                while (i < length && sqlText[i] !== ']') i++;
                if (i < length) i++;
                tokens.push({ type: 'IDENTIFIER', value: sqlText.substring(start, i) });
                continue;
            }

            // Quoted Identifier "Table"
            if (char === '"') {
                let start = i;
                i++;
                while (i < length && sqlText[i] !== '"') i++;
                if (i < length) i++;
                tokens.push({ type: 'IDENTIFIER', value: sqlText.substring(start, i) });
                continue;
            }

            // Punctuation
            if (/[(),;]/.test(char)) {
                tokens.push({ type: 'PUNCTUATION', value: char });
                i++;
                continue;
            }

            // Identifiers / Keywords / Operators
            const identMatch = sqlText.substring(i).match(/^[a-zA-Z0-9_#@]+/);
            if (identMatch) {
                const val = identMatch[0];
                const upperVal = val.toUpperCase();
                const keywords = new Set(['SELECT', 'FROM', 'WHERE', 'JOIN', 'ON', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'FULL', 'CROSS', 'APPLY', 'WITH', 'AS', 'INTO', 'INSERT', 'UPDATE', 'DELETE', 'AND', 'OR', 'UNION', 'ALL', 'INTERSECT', 'EXCEPT']);
                if (keywords.has(upperVal)) {
                    tokens.push({ type: 'KEYWORD', value: upperVal, original: val });
                } else {
                    tokens.push({ type: 'IDENTIFIER', value: val });
                }
                i += val.length;
                continue;
            }

            // Fallback: any other character (e.g. operators like =, <, >, .)
            tokens.push({ type: 'OPERATOR', value: char });
            i++;
        }
        return tokens;
    },

    // 2. Statement Splitter
    splitStatements(tokens) {
        const statements = [];
        let currentStmt = [];
        let parenDepth = 0;

        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i];
            
            if (t.type === 'PUNCTUATION' && t.value === '(') parenDepth++;
            if (t.type === 'PUNCTUATION' && t.value === ')') parenDepth--;

            if (t.type === 'PUNCTUATION' && t.value === ';' && parenDepth === 0) {
                if (currentStmt.length > 0) {
                    statements.push(currentStmt);
                    currentStmt = [];
                }
                continue;
            }
            
            // Heuristic split: if we see WITH or SELECT or INSERT at depth 0, and we already have a statement, we split (if missing semicolon)
            // But we must be careful with 'WITH' inside other statements, though usually WITH is at top level
            if (parenDepth === 0 && t.type === 'KEYWORD' && ['WITH', 'SELECT', 'INSERT', 'UPDATE', 'DELETE'].includes(t.value)) {
                // If the previous tokens form a complete statement (very naive check: if we have stuff)
                // Actually, T-SQL requires semicolons before WITH if it's not the first statement. Let's just trust semicolons or large breaks.
                // For safety, we only split on semicolon for now, except if we are really stuck. Let's rely on semicolons or top-level WITH.
            }

            currentStmt.push(t);
        }
        if (currentStmt.length > 0) statements.push(currentStmt);
        return statements;
    },

    // 3. Extract tables/joins from a segment
    extractDependencies(tokens, blockOwnerName, result, ddlSchemas) {
        let i = 0;
        
        const findSchema = (tblName) => {
            if (!tblName || !ddlSchemas) return null;
            const clean = tblName.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
            for (const key of Object.keys(ddlSchemas)) {
                const cleanKey = key.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                if (cleanKey === clean) return ddlSchemas[key];
            }
            return null;
        };

        const getFullIdentifier = (startIndex) => {
            let j = startIndex;
            let parts = [];
            while (j < tokens.length) {
                const t = tokens[j];
                if (t.type === 'WHITESPACE' || t.type === 'COMMENT') { j++; continue; }
                if (t.type === 'IDENTIFIER') {
                    parts.push(t.value);
                    j++;
                    // Check if next is '.'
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

        while (i < tokens.length) {
            const t = tokens[i];
            
            if (t.type === 'KEYWORD' && (t.value === 'FROM' || t.value === 'JOIN' || t.value === 'APPLY')) {
                const isApply = (t.value === 'APPLY');
                let j = i + 1;
                
                // For CROSS/OUTER APPLY, there might be a subquery (...) AS alias
                let nextNonWhitespace = j;
                while (nextNonWhitespace < tokens.length && (tokens[nextNonWhitespace].type === 'WHITESPACE' || tokens[nextNonWhitespace].type === 'COMMENT')) nextNonWhitespace++;
                
                if (nextNonWhitespace < tokens.length && tokens[nextNonWhitespace].type === 'PUNCTUATION' && tokens[nextNonWhitespace].value === '(') {
                    // It's a subquery. It's essentially an anonymous CTE.
                    // For now, we will just parse it to extract internal tables, but we won't create a dedicated node unless we want to.
                    // Let's just skip it and let the general token scan inside the subquery catch its FROM clauses.
                    i = nextNonWhitespace + 1;
                    continue;
                }

                const { fullIdent, endIndex } = getFullIdentifier(nextNonWhitespace);
                if (fullIdent) {
                    let tableName = fullIdent.replace(/[`"\[\]]/g, '').split('.').pop().toLowerCase();
                    let alias = tableName;
                    
                    // Look for alias
                    let k = endIndex;
                    while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    if (k < tokens.length && tokens[k].type === 'KEYWORD' && tokens[k].value === 'AS') {
                        k++;
                        while (k < tokens.length && (tokens[k].type === 'WHITESPACE' || tokens[k].type === 'COMMENT')) k++;
                    }
                    if (k < tokens.length && tokens[k].type === 'IDENTIFIER') {
                        alias = tokens[k].value.replace(/[`"\[\]]/g, '').toLowerCase();
                        k++;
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
                            if (!result.flows.some(f => f.source === tableName && f.target === blockOwnerName)) {
                                result.flows.push({ source: tableName, target: blockOwnerName, flowType: isApply ? 'Apply Flow' : 'Data Flow' });
                            }
                            
                            // Log Joins
                            if (t.value === 'JOIN' || t.value === 'APPLY') {
                                // Find previous token for join type
                                let joinTypeStr = t.value === 'APPLY' ? 'CROSS APPLY' : 'INNER JOIN';
                                if (i > 0) {
                                    let prev = i - 1;
                                    while (prev >= 0 && (tokens[prev].type === 'WHITESPACE' || tokens[prev].type === 'COMMENT')) prev--;
                                    if (prev >= 0 && tokens[prev].type === 'KEYWORD') {
                                        if (tokens[prev].value === 'CROSS' || tokens[prev].value === 'OUTER' || tokens[prev].value === 'INNER' || tokens[prev].value === 'LEFT' || tokens[prev].value === 'RIGHT' || tokens[prev].value === 'FULL') {
                                            joinTypeStr = tokens[prev].value + ' ' + (t.value === 'APPLY' ? 'APPLY' : 'JOIN');
                                        }
                                    }
                                }
                                
                                result.joins.push({
                                    source: tableName,
                                    target: blockOwnerName, // Approximated
                                    joinType: joinTypeStr,
                                    condition: 'Parsed Cond',
                                    blockOwner: blockOwnerName
                                });
                            }
                        }
                    }
                    i = k;
                    continue;
                }
            }
            i++;
        }
    },

    // Parse a single statement (or CTE block)
    parseStatement(tokens, result, ddlSchemas) {
        // Strip whitespace at edges
        let start = 0; while (start < tokens.length && (tokens[start].type === 'WHITESPACE' || tokens[start].type === 'COMMENT')) start++;
        if (start >= tokens.length) return;

        // Check for WITH
        if (tokens[start].type === 'KEYWORD' && tokens[start].value === 'WITH') {
            let i = start + 1;
            while (i < tokens.length) {
                while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                if (i >= tokens.length) break;
                
                // Might be CTE Name
                if (tokens[i].type === 'IDENTIFIER') {
                    let cteName = tokens[i].value.replace(/[`"\[\]]/g, '').toLowerCase();
                    i++;
                    while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                    if (i < tokens.length && tokens[i].type === 'KEYWORD' && tokens[i].value === 'AS') {
                        i++;
                        while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                        if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') {
                            // Extract CTE Body
                            let parenDepth = 1;
                            let cteStart = i + 1;
                            i++;
                            while (i < tokens.length) {
                                if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === '(') parenDepth++;
                                if (tokens[i].type === 'PUNCTUATION' && tokens[i].value === ')') parenDepth--;
                                if (parenDepth === 0) break;
                                i++;
                            }
                            let cteBodyTokens = tokens.slice(cteStart, i);
                            
                            result.ctes[cteName] = {
                                name: cteName,
                                sql: cteBodyTokens.map(t => t.original || t.value).join(''),
                                columns: [],
                                dependencies: []
                            };
                            result.tables[cteName] = {
                                name: cteName,
                                type: 'cte',
                                columns: [],
                                sql: result.ctes[cteName].sql
                            };
                            
                            this.extractDependencies(cteBodyTokens, cteName, result, ddlSchemas);
                            
                            i++;
                            while (i < tokens.length && (tokens[i].type === 'WHITESPACE' || tokens[i].type === 'COMMENT')) i++;
                            if (i < tokens.length && tokens[i].type === 'PUNCTUATION' && tokens[i].value === ',') {
                                i++; // Next CTE
                                continue;
                            } else {
                                // End of WITH block, rest is the main query of this statement
                                let mainTokens = tokens.slice(i);
                                this.parseStatement(mainTokens, result, ddlSchemas);
                                return;
                            }
                        }
                    }
                } else {
                    // Not a valid CTE structure, break out
                    break;
                }
            }
        }
        
        // Handle SELECT INTO
        let intoTable = null;
        for (let i = start; i < tokens.length; i++) {
            if (tokens[i].type === 'KEYWORD' && tokens[i].value === 'INTO') {
                let j = i + 1;
                while (j < tokens.length && (tokens[j].type === 'WHITESPACE' || tokens[j].type === 'COMMENT')) j++;
                if (j < tokens.length && (tokens[j].type === 'IDENTIFIER' || tokens[j].type === 'STRING')) {
                    intoTable = tokens[j].value.replace(/[`"\[\]]/g, '').toLowerCase();
                    break;
                }
            }
        }

        let outputName = intoTable || 'main_query_output';
        let outputType = intoTable ? 'temp_table' : 'output';

        // Add node for output if it doesn't exist
        if (!result.tables[outputName] || result.tables[outputName].type === 'table') {
            result.tables[outputName] = {
                name: outputName === 'main_query_output' ? 'Final Query Result' : outputName,
                type: outputType,
                columns: [],
                sql: tokens.map(t => t.original || t.value).join('')
            };
        }

        this.extractDependencies(tokens, outputName, result, ddlSchemas);
    },

    parseDDL(ddlText) {
        const schemas = {};
        if (!ddlText || !ddlText.trim()) return schemas;

        const cleanedDDL = ddlText.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const tableHeaderRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\(/gi;
        let headerMatch;

        while ((headerMatch = tableHeaderRegex.exec(cleanedDDL)) !== null) {
            const tableName = headerMatch[1].replace(/[`"\[\]]/g, '').toLowerCase();
            let bodyStart = tableHeaderRegex.lastIndex;
            let parenDepth = 1;
            let bodyEnd = -1;

            for (let i = bodyStart; i < cleanedDDL.length; i++) {
                if (cleanedDDL[i] === '(') parenDepth++;
                else if (cleanedDDL[i] === ')') parenDepth--;
                if (parenDepth === 0) {
                    bodyEnd = i;
                    break;
                }
            }

            if (bodyEnd !== -1) {
                const body = cleanedDDL.substring(bodyStart, bodyEnd);
                const columns = [];
                const lines = [];
                let current = '';
                let innerDepth = 0;

                for (let i = 0; i < body.length; i++) {
                    const char = body[i];
                    if (char === '(') innerDepth++;
                    else if (char === ')') innerDepth--;
                    if (char === ',' && innerDepth === 0) {
                        lines.push(current.trim());
                        current = '';
                    } else {
                        current += char;
                    }
                }
                if (current.trim()) lines.push(current.trim());

                for (const line of lines) {
                    if (!line) continue;
                    if (/(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?(?:PRIMARY\s+KEY|UNIQUE)\b/i.test(line)) {
                        const pkMatch = line.match(/\(([^)]+)\)/);
                        if (pkMatch) {
                            const pkCols = pkMatch[1].split(',').map(s => s.replace(/[`"\[\]]/g, '').replace(/\b(?:ASC|DESC)\b/gi, '').trim().toLowerCase());
                            const isComposite = pkCols.length > 1;
                            columns.forEach(col => { 
                                if (pkCols.includes(col.name)) {
                                    col.isPK = true;
                                    if (isComposite) col.isCompositePK = true;
                                }
                            });
                        }
                        continue;
                    }
                    if (/(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?FOREIGN\s+KEY/i.test(line) && /REFERENCES/i.test(line)) {
                        const fkMatch = line.match(/FOREIGN\s+KEY\s*(?:\([^)]*\))?\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\)\s*REFERENCES\s+(?:[`"\[\]a-zA-Z0-9_]+\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\)/i);
                        if (fkMatch) {
                            const fkColName = fkMatch[1].replace(/[`"\[\]]/g, '').toLowerCase();
                            const targetTable = fkMatch[2].replace(/[`"\[\]]/g, '').toLowerCase();
                            const targetCol = fkMatch[3].replace(/[`"\[\]]/g, '').toLowerCase();
                            columns.forEach(col => {
                                if (col.name === fkColName) {
                                    col.isFK = true;
                                    col.references = `${targetTable}(${targetCol})`;
                                }
                            });
                        }
                        continue;
                    }
                    if (/^(?:CONSTRAINT|INDEX|KEY|UNIQUE|CHECK|PERIOD|WITH|ON)\b/i.test(line)) continue;

                    const parts = line.split(/\s+/);
                    if (parts.length >= 2) {
                        const colName = parts[0].replace(/[`"\[\]]/g, '').toLowerCase();
                        if (!colName || ['constraint', 'primary', 'foreign', 'unique', 'check', 'index', 'key'].includes(colName)) continue;

                        const dataType = parts[1].replace(/[`"\[\]]/g, '').toUpperCase();
                        const isPK = /PRIMARY\s+KEY/i.test(line);
                        const isFK = /REFERENCES\s+(?:[`"\[\]a-zA-Z0-9_]+\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/i.test(line);
                        let references = null;
                        if (isFK) {
                            const refMatch = line.match(/REFERENCES\s+(?:[`"\[\]a-zA-Z0-9_]+\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\([`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\)/i);
                            if (refMatch) references = `${refMatch[1].replace(/[`"\[\]]/g, '').toLowerCase()}(${refMatch[2].replace(/[`"\[\]]/g, '').trim().toLowerCase()})`;
                        }

                        columns.push({
                            name: colName,
                            type: dataType,
                            isPK: isPK,
                            isFK: isFK,
                            references: references
                        });
                    }
                }

                schemas[tableName] = { 
                    name: tableName, 
                    columns: columns,
                    rawDDL: ddlText.substring(bodyStart - headerMatch[0].length, bodyEnd + 1)
                };
                tableHeaderRegex.lastIndex = bodyEnd + 1;
            }
        }

        // Parse ALTER TABLE constraints
        const alterRegex = /ALTER\s+TABLE\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s+(?:WITH\s+(?:CHECK|NOCHECK)\s+)?ADD\s+(?:CONSTRAINT\s+[`"\[\]a-zA-Z0-9_]+\s+)?(PRIMARY\s+KEY|FOREIGN\s+KEY)\s*(?:CLUSTERED\s+|NONCLUSTERED\s+)?\(([^)]+)\)(?:\s*REFERENCES\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\(([^)]+)\))?/gi;
        let alterMatch;
        while ((alterMatch = alterRegex.exec(cleanedDDL)) !== null) {
            const tableName = alterMatch[1].toLowerCase();
            const constraintType = alterMatch[2].toUpperCase();
            const cols = alterMatch[3].split(',').map(s => s.replace(/[`"\[\]]/g, '').replace(/\b(?:ASC|DESC)\b/gi, '').trim().toLowerCase());
            
            if (schemas[tableName]) {
                if (constraintType === 'PRIMARY KEY') {
                    const isComposite = cols.length > 1;
                    schemas[tableName].columns.forEach(col => {
                        if (cols.includes(col.name)) {
                            col.isPK = true;
                            if (isComposite) col.isCompositePK = true;
                        }
                    });
                } else if (constraintType === 'FOREIGN KEY' && alterMatch[4] && alterMatch[5]) {
                    const targetTable = alterMatch[4].toLowerCase();
                    const targetCols = alterMatch[5].split(',').map(s => s.replace(/[`"\[\]]/g, '').trim().toLowerCase());
                    cols.forEach((colName, idx) => {
                        const targetColName = targetCols[idx] || targetCols[0];
                        schemas[tableName].columns.forEach(col => {
                            if (col.name === colName) {
                                col.isFK = true;
                                col.references = `${targetTable}(${targetColName})`;
                            }
                        });
                    });
                }
            }
        }

        // Parse CREATE UNIQUE INDEX
        const indexRegex = /CREATE\s+UNIQUE\s+(?:NONCLUSTERED\s+)?INDEX\s+[`"\[\]a-zA-Z0-9_]+\s+ON\s+(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*\s*\(([^)]+)\)/gi;
        let indexMatch;
        while ((indexMatch = indexRegex.exec(cleanedDDL)) !== null) {
            const tableName = indexMatch[1].toLowerCase();
            const cols = indexMatch[2].split(',').map(s => s.replace(/[`"\[\]]/g, '').replace(/\b(?:ASC|DESC)\b/gi, '').trim().toLowerCase());
            if (schemas[tableName]) {
                const isComposite = cols.length > 1;
                schemas[tableName].columns.forEach(col => {
                    if (cols.includes(col.name)) {
                        col.isPK = true; // Map unique index as PK for IR purposes
                        if (isComposite) col.isCompositePK = true;
                    }
                });
            }
        }

        return schemas;
    },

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

        // Topological Expansion Pass: run 3 times to propagate '*' through nested CTEs
        for (let pass = 0; pass < 3; pass++) {
            for (const tableName of Object.keys(result.tables)) {
                const table = result.tables[tableName];
                if (table.type === 'cte' || table.type === 'temp_table' || table.type === 'output') {
                    if (table.sql) {
                        table.columns = this.extractSelectColumns(table.sql, result, tableName);
                        if (result.ctes[tableName]) {
                            result.ctes[tableName].columns = table.columns;
                        }
                    }
                }
            }
        }

        // Resolve tblPrefix to srcTable for accurate column lineage in visualizer
        for (const tableName of Object.keys(result.tables)) {
            const table = result.tables[tableName];
            const localAliasMap = table.aliasMap || result.aliasMap;
            
            if (table.columns) {
                table.columns.forEach(col => {
                    if (col.tblPrefix) {
                        col.srcTable = localAliasMap[col.tblPrefix.toLowerCase()] || col.tblPrefix.toLowerCase();
                    }
                    if (col.srcCols) {
                        col.srcCols.forEach(sc => {
                            if (sc.tblPrefix) {
                                sc.srcTable = localAliasMap[sc.tblPrefix.toLowerCase()] || sc.tblPrefix.toLowerCase();
                            }
                        });
                        col.srcTables = col.srcCols.map(sc => sc.srcTable).filter(Boolean);
                    }
                    if (col.unionSources) {
                        col.unionSources.forEach(us => {
                            if (us.tblPrefix) {
                                us.srcTable = localAliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
                            }
                        });
                        if (!col.srcTables) col.srcTables = [];
                        col.srcTables.push(...col.unionSources.map(us => us.srcTable).filter(Boolean));
                        col.srcTables = [...new Set(col.srcTables)]; // Ensure uniqueness
                    }
                });
            }
        }

        return result;
    },

    extractSelectColumns(queryStr, result = null, tableName = null) {
        const splitUnionArms = (sql) => {
            const arms = [];
            let depth = 0, current = '', i = 0;
            while (i < sql.length) {
                const ch = sql[i];
                if (ch === '(') { depth++; current += ch; i++; continue; }
                if (ch === ')') { depth--; current += ch; i++; continue; }
                if (depth === 0) {
                    const remaining = sql.substring(i);
                    const setOpMatch = remaining.match(/^\s*\b(UNION\s+ALL|UNION|INTERSECT|EXCEPT)\b\s*/i);
                    if (setOpMatch) {
                        arms.push(current.trim());
                        current = '';
                        i += setOpMatch[0].length;
                        continue;
                    }
                }
                current += ch;
                i++;
            }
            if (current.trim()) arms.push(current.trim());
            return arms.length > 0 ? arms : [sql];
        };

        const extractFromOneSelect = (selectStr) => {
            const cols = [];
            // Remove comments to allow matching SELECT
            const cleanStr = selectStr.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
            const selectMatch = cleanStr.match(/^\s*SELECT\s+(?:DISTINCT\s+|TOP\s+\d+\s+)?/i);
            if (!selectMatch) return cols;
            
            let afterSelect = cleanStr.substring(selectMatch[0].length);
            let fromIdx = -1, depth = 0;
            for (let j = 0; j < afterSelect.length; j++) {
                if (afterSelect[j] === '(') depth++;
                else if (afterSelect[j] === ')') depth--;
                if (depth === 0 && /\bFROM\b/i.test(afterSelect.substring(j, j + 5))) {
                    fromIdx = j;
                    break;
                }
            }
            const colList = fromIdx !== -1 ? afterSelect.substring(0, fromIdx) : afterSelect;
            
            // Subquery Peeling
            const localSchemas = {};
            if (fromIdx !== -1) {
                const fromClause = afterSelect.substring(fromIdx + 4);
                let inDepth = 0;
                let currentSub = '';
                let subqueries = [];
                for (let k = 0; k < fromClause.length; k++) {
                    if (fromClause[k] === '(') {
                        if (inDepth === 0) currentSub = '';
                        else currentSub += '(';
                        inDepth++;
                    } else if (fromClause[k] === ')') {
                        inDepth--;
                        if (inDepth === 0) {
                            if (/^\s*SELECT\b/i.test(currentSub)) {
                                let remainder = fromClause.substring(k + 1);
                                let aliasMatch = remainder.match(/^\s*(?:AS\s+)?([a-zA-Z0-9_]+)/i);
                                let alias = aliasMatch ? aliasMatch[1].toLowerCase() : `inline_${subqueries.length}`;
                                subqueries.push({ alias, sql: currentSub });
                            }
                        } else {
                            currentSub += ')';
                        }
                    } else if (inDepth > 0) {
                        currentSub += fromClause[k];
                    }
                }
                for (let sq of subqueries) {
                    localSchemas[sq.alias] = extractFromOneSelect(sq.sql);
                }
            }

            const rawItems = [];
            let curr = '', d = 0;
            let inSingleQuote = false, inDoubleQuote = false;
            for (let j = 0; j < colList.length; j++) {
                const ch = colList[j];
                if (ch === "'" && !inDoubleQuote) inSingleQuote = !inSingleQuote;
                else if (ch === '"' && !inSingleQuote) inDoubleQuote = !inDoubleQuote;
                
                if (!inSingleQuote && !inDoubleQuote) {
                    if (ch === '(') d++;
                    else if (ch === ')') d--;
                    
                    if (ch === ',' && d === 0) {
                        rawItems.push(curr.trim());
                        curr = '';
                        continue;
                    }
                }
                curr += ch;
            }
            if (curr.trim()) rawItems.push(curr.trim());

            rawItems.forEach(item => {
                if (!item || item.startsWith('--')) return;
                
                // Handle * or prefix.*
                const starMatch = item.match(/^(?:([a-zA-Z0-9_]+)\.)?\*$/);
                if (starMatch) {
                    const tblPrefix = starMatch[1] ? starMatch[1].toLowerCase() : null;
                    if (result && result.tables) {
                        let sourcesToExpand = [];
                        const localAliasMap = (tableName && result.tables[tableName] && result.tables[tableName].aliasMap) ? result.tables[tableName].aliasMap : result.aliasMap;
                        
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
                            
                            // Check explicit dependencies (CTEs) or fallback to data flows (main query)
                            let deps = [];
                            if (tableName && result.tables[tableName] && result.tables[tableName].dependencies) {
                                deps = result.tables[tableName].dependencies;
                            } else if (tableName && result.flows) {
                                deps = result.flows.filter(f => f.target === tableName).map(f => f.source);
                            }
                            
                            for (const dep of deps) {
                                if (result.tables[dep]) {
                                    sourcesToExpand.push({ alias: dep, isInline: false, cols: result.tables[dep].columns || [] });
                                } else {
                                    // Sometimes alias map has the target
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
                                            tblPrefix: c.tblPrefix, // PRESERVE
                                            srcCol: c.srcCol        // PRESERVE
                                        });
                                    } else {
                                        cols.push({
                                            name: c.name,
                                            type: 'COL',
                                            tblPrefix: src.alias,   // RESET TO IMMEDIATE CTE/TABLE ALIAS
                                            srcCol: c.name          // RESET TO CTE'S EXPORTED COL NAME
                                        });
                                    }
                                }
                            }
                            if (expandedCount > 0) {
                                return; // Expanded successfully
                            }
                        }
                    }
                    
                    // Fallback to literal *
                    cols.push({ name: '*', type: 'COL', tblPrefix: tblPrefix, srcCol: '*' });
                    return;
                }

                const asMatch = item.match(/^(?:([a-zA-Z0-9_]+)\.)?([a-zA-Z0-9_]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?$/i);
                if (asMatch) {
                    const tblPrefix = asMatch[1] ? asMatch[1].toLowerCase() : null;
                    const srcCol = asMatch[2].toLowerCase();
                    const outCol = asMatch[3] ? asMatch[3].toLowerCase() : srcCol;
                    cols.push({ name: outCol, type: 'COL', tblPrefix: tblPrefix, srcCol: srcCol });
                } else {
                    const exprAs = item.match(/\bAS\s+([a-zA-Z0-9_]+)$/i) || item.match(/[\.\s]([a-zA-Z0-9_]+)$/);
                    const outCol = exprAs ? exprAs[1].toLowerCase() : 'expr_' + cols.length;
                    
                    let calcType = 'CALC';
                    if (/\bOVER\s*\(/i.test(item)) calcType = 'WINDOW';
                    else if (/\bCASE\s+WHEN\b/i.test(item)) calcType = 'CONDITIONAL';

                    const extractIdentifiers = (exprStr) => {
                        const identifiers = [];
                        const words = exprStr.match(/[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)?/g) || [];
                        const sqlKeywords = new Set(['CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AS', 'AND', 'OR', 'IS', 'NULL', 'IN', 'EXISTS', 'NOT', 'CAST', 'CONVERT', 'OVER', 'PARTITION', 'BY', 'ORDER', 'ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'COALESCE', 'ISNULL', 'IFNULL', 'NULLIF', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'DATEADD', 'DATEDIFF', 'DATEPART', 'YEAR', 'MONTH', 'DAY', 'GETDATE', 'CURRENT_TIMESTAMP', 'ROUND', 'DATE', 'CONCAT', 'SUBSTRING', 'LEFT', 'RIGHT', 'LEAD', 'LAG']);
                        for (const word of words) {
                            if (/^\d+(\.\d+)?$/.test(word)) continue;
                            if (sqlKeywords.has(word.toUpperCase())) continue;
                            if (/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)?$/.test(word)) {
                                const parts = word.split('.');
                                if (parts.length === 2) {
                                    identifiers.push({ tblPrefix: parts[0].toLowerCase(), srcCol: parts[1].toLowerCase() });
                                } else {
                                    identifiers.push({ tblPrefix: null, srcCol: word.toLowerCase() });
                                }
                            }
                        }
                        return identifiers;
                    };
                    
                    let exprStr = item;
                    if (exprAs) {
                        exprStr = item.substring(0, item.length - exprAs[0].length);
                    }
                    let sourceCols = extractIdentifiers(exprStr);

                    if (sourceCols.length > 0) {
                        cols.push({ name: outCol, type: 'EXPR', calcType, sourceCols });
                    } else {
                        cols.push({ name: outCol, type: 'EXPR', calcType });
                    }
                }
            });
            return cols;
        };

        const cleanQueryStr = queryStr.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const arms = splitUnionArms(cleanQueryStr);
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
                      if (pc.srcCols) {
                          pc.unionSources.push(...pc.srcCols);
                      } else if (pc.tblPrefix || pc.srcCol) {
                          pc.unionSources.push({ tblPrefix: pc.tblPrefix, srcCol: pc.srcCol });
                      }
                  }
                  if (ac) {
                      if (ac.srcCols) {
                          pc.unionSources.push(...ac.srcCols);
                      } else if (ac.tblPrefix || ac.srcCol) {
                          pc.unionSources.push({ tblPrefix: ac.tblPrefix, srcCol: ac.srcCol });
                      }
                  }
            }
        }
        return primaryCols;
    },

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

        return requiredCols;
    }
};

// If in Node environment (for testing)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = SQLMindMapParser;
} else if (typeof window !== 'undefined') {
    window.SQLMindMapParser = SQLMindMapParser;
}
