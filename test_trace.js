const fs = require('fs');

const code1 = fs.readFileSync('C:/AI Dev/SQL Mind Map/parser.js', 'utf8');
const wrap1 = code1 + '\nmodule.exports = ModularSQLParser;';
const parser1 = eval(wrap1);
const parsedData = parser1.parseSQL(fs.readFileSync('query.sql', 'utf8'));

// Emulate app.js getUltimateColumnSources
function getUltimateColumnSources(entityKey, colName, parsedData, visited = new Set()) {
    const traceKey = entityKey + '.' + colName.toLowerCase();
    if (visited.has(traceKey)) return [];
    visited.add(traceKey);

    const entity = parsedData.tables[entityKey];
    if (!entity) return [];

    if (entity.type === 'table') {
        const colDef = (entity.columns || []).find(c => c.name.toLowerCase() === colName.toLowerCase());
        return [{
            table: entityKey,
            column: colDef ? colDef.name : colName,
            type: colDef ? colDef.type : 'VARCHAR(255)'
        }];
    }

    const results = [];
    const incomingFlows = parsedData.flows.filter(f => f.target === entityKey && f.targetCol && f.targetCol.toLowerCase() === colName.toLowerCase() && f.flowType !== 'Join Flow');

    if (incomingFlows.length > 0) {
        incomingFlows.forEach(f => {
            results.push(...getUltimateColumnSources(f.source, f.sourceCol, parsedData, new Set(visited)));
        });
    } else {
        const colDef = (entity.columns || []).find(c => c.name.toLowerCase() === colName.toLowerCase());
        if (colDef) {
            if (colDef.unionSources && colDef.unionSources.length > 0) {
                colDef.unionSources.forEach(us => {
                    const srcColName = us.srcCol || colDef.srcCol || colName;
                    let upTbl = null;
                    if (us.tblPrefix) {
                        upTbl = parsedData.aliasMap[us.tblPrefix.toLowerCase()] || us.tblPrefix.toLowerCase();
                    }
                    if (upTbl && parsedData.tables[upTbl]) {
                        results.push(...getUltimateColumnSources(upTbl, srcColName, parsedData, new Set(visited)));
                    } else {
                        const upstreamTables = parsedData.flows.filter(f => f.target === entityKey).map(f => f.source);
                        for (const upKey of upstreamTables) {
                            if (parsedData.tables[upKey]) {
                                const hasCol = (parsedData.tables[upKey].columns || []).some(c => c.name.toLowerCase() === srcColName.toLowerCase());
                                if (hasCol) {
                                    results.push(...getUltimateColumnSources(upKey, srcColName, parsedData, new Set(visited)));
                                }
                            }
                        }
                    }
                });
            } else if (colDef.srcCols && colDef.srcCols.length > 0) {
                colDef.srcCols.forEach(sc => {
                    const srcColName = sc.srcCol || colName;
                    let upTbl = null;
                    if (sc.tblPrefix) {
                        upTbl = parsedData.aliasMap[sc.tblPrefix.toLowerCase()] || sc.tblPrefix.toLowerCase();
                    }
                    if (upTbl && parsedData.tables[upTbl]) {
                        results.push(...getUltimateColumnSources(upTbl, srcColName, parsedData, new Set(visited)));
                    } else {
                        const upstreamTables = parsedData.flows.filter(f => f.target === entityKey).map(f => f.source);
                        for (const upKey of upstreamTables) {
                            if (parsedData.tables[upKey]) {
                                const hasCol = (parsedData.tables[upKey].columns || []).some(c => c.name.toLowerCase() === srcColName.toLowerCase());
                                if (hasCol) {
                                    results.push(...getUltimateColumnSources(upKey, srcColName, parsedData, new Set(visited)));
                                }
                            }
                        }
                    }
                });
            } else {
                const srcColName = colDef.srcCol || colName;
                let upTbl = null;
                if (colDef.tblPrefix) {
                    upTbl = parsedData.aliasMap[colDef.tblPrefix.toLowerCase()] || colDef.tblPrefix.toLowerCase();
                }
                if (upTbl && parsedData.tables[upTbl]) {
                    results.push(...getUltimateColumnSources(upTbl, srcColName, parsedData, new Set(visited)));
                } else {
                    const upstreamTables = parsedData.flows.filter(f => f.target === entityKey).map(f => f.source);
                    for (const upKey of upstreamTables) {
                        if (parsedData.tables[upKey]) {
                            const hasCol = (parsedData.tables[upKey].columns || []).some(c => c.name.toLowerCase() === srcColName.toLowerCase());
                            if (hasCol) {
                                results.push(...getUltimateColumnSources(upKey, srcColName, parsedData, new Set(visited)));
                            }
                        }
                    }
                }
            }
        } else {
            const upstreamTables = parsedData.flows.filter(f => f.target === entityKey).map(f => f.source);
            for (const upKey of upstreamTables) {
                if (parsedData.tables[upKey]) {
                    const hasCol = (parsedData.tables[upKey].columns || []).some(c => c.name.toLowerCase() === colName.toLowerCase());
                    if (hasCol) {
                        results.push(...getUltimateColumnSources(upKey, colName, parsedData, new Set(visited)));
                    }
                }
            }
        }
    }
    return results;
}

console.log(JSON.stringify(getUltimateColumnSources('main_query_output', 'total_monthly_rain', parsedData), null, 2));

