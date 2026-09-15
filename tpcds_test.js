const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

// Load parser
const parserCode = fs.readFileSync('parser.js', 'utf8');
eval(parserCode.replace('const SQLMindMapParser =', 'global.SQLMindMapParser ='));

const queriesDir = path.join(__dirname, 'tpcds_temp', 'queries');
const queryFiles = fs.readdirSync(queriesDir).filter(f => f.endsWith('.sql'));

console.log(`Found ${queryFiles.length} TPC-DS queries. Starting test...`);

let passed = 0;
let failed = 0;
const failures = [];

const startT = performance.now();

let totalTables = 0;
let totalJoins = 0;

for (const file of queryFiles) {
    const filePath = path.join(queriesDir, file);
    const sqlText = fs.readFileSync(filePath, 'utf8');
    
    try {
        const parsed = SQLMindMapParser.parseSQL(sqlText);
        // Verify output structure
        if (!parsed || !parsed.tables || !parsed.joins) {
            throw new Error('Invalid output format');
        }
        totalTables += Object.keys(parsed.tables).length;
        totalJoins += parsed.joins.length;
        passed++;
    } catch (e) {
        failed++;
        failures.push({ file, error: e.message });
    }
}

const elapsed = (performance.now() - startT).toFixed(2);

console.log(`\n--- TPC-DS QUERY TEST RESULTS ---`);
console.log(`Total queries tested: ${queryFiles.length}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total Table/CTE references extracted: ${totalTables}`);
console.log(`Total Joins mapped: ${totalJoins}`);
console.log(`Time taken: ${elapsed}ms`);

if (failed > 0) {
    console.log(`\nFailures:`);
    failures.forEach(f => {
        console.log(` - ${f.file}: ${f.error}`);
    });
}
