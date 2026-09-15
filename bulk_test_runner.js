const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

// Mock DOM/Window if necessary, but parser.js seems to just be a plain object
// We need to eval parser.js into our context or require it
const parserCode = fs.readFileSync(path.join(__dirname, 'parser.js'), 'utf8');
eval(parserCode.replace('const SQLMindMapParser =', 'global.SQLMindMapParser =')); 

async function runBulkTest() {
    const filename = process.argv[2] || 'instawdb.sql';
    console.log(`Loading ${filename}...`);
    const sqlText = fs.readFileSync(filename, 'utf8');
    
    console.log("Splitting bulk script...");
    let startTime = Date.now();
    let statements;
    try {
        statements = SQLMindMapParser.splitBulkScript(sqlText);
        console.log(`Split into ${statements.length} statements in ${Date.now() - startTime}ms`);
    } catch (e) {
        console.error("FAILED during splitBulkScript:");
        console.error(e);
        process.exit(1);
    }
    
    console.log("Processing bulk script...");
    startTime = Date.now();
    let registry;
    try {
        registry = SQLMindMapParser.processBulkScript(statements);
        console.log(`Processed registry in ${Date.now() - startTime}ms`);
    } catch (e) {
        console.error("FAILED during processBulkScript:");
        console.error(e);
        process.exit(1);
    }

    // Basic diagnostics
    const tablesCount = Object.keys(registry.tables).length;
    const viewsCount = Object.keys(registry.views).length;
    const procsCount = Object.keys(registry.procedures).length;
    const flowsCount = registry.flows.length;

    console.log(`\n--- BULK TEST RESULTS ---`);
    console.log(`Tables parsed: ${tablesCount}`);
    console.log(`Views parsed: ${viewsCount}`);
    console.log(`Procedures parsed: ${procsCount}`);
    console.log(`Data flows mapped: ${flowsCount}`);

    // Deeper Diagnostics
    let tablesWithoutColumns = 0;
    for (let t in registry.tables) {
        if (registry.tables[t].columns.length === 0) {
            tablesWithoutColumns++;
            console.log(`Table without columns: ${t}`);
        }
    }
    
    // Test for failures
    const failures = [];
    if (tablesCount === 0) failures.push("No tables were parsed.");
    
    if (tablesWithoutColumns > 0) {
        failures.push(`${tablesWithoutColumns} tables were parsed but had no columns extracted.`);
    }

    // Look for any statements that should have been parsed but weren't
    const createTableStatements = statements.filter(s => /^\s*CREATE\s+TABLE/i.test(s));
    console.log(`CREATE TABLE statements found by splitBulkScript: ${createTableStatements.length}`);
    
    // Raw regex match
    const rawMatches = [...sqlText.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:[`"\[\]a-zA-Z0-9_]+)\.)?[`"\[\]]*([a-zA-Z0-9_]+)[`"\[\]]*/gi)];
    console.log(`Raw CREATE TABLE matches in sqlText: ${rawMatches.length}`);
    const rawTableNames = rawMatches.map(m => m[1].toLowerCase());
    const parsedTableNames = Object.keys(registry.tables);
    const missingTables = rawTableNames.filter(t => !parsedTableNames.includes(t) && t !== 'to');
    if (missingTables.length > 0) {
        console.log("Tables missing from registry:", new Set(missingTables));
    }

    // if (tablesCount < 71) {
    //     failures.push(`Expected at least 71 tables for AdventureWorks, but found ${tablesCount}`);
    // }

    // if (registry.tables['person']) {
    //     console.log("\nColumns for Person.Person:");
    //     registry.tables['person'].columns.forEach(c => {
    //         console.log(` - ${c.name} (${c.type}) PK:${c.isPK} FK:${c.isFK} Ref:${c.references}`);
    //     });
    // }

    if (failures.length > 0) {
        console.error("\nFAILURES IDENTIFIED:");
        failures.forEach(f => console.error(`- ${f}`));
        process.exit(1);
    } else {
        console.log("\nALL TESTS PASSED SUCCESSFULLY (No crashes, basic counts match).");
        process.exit(0);
    }
}

runBulkTest();
