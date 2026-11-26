const fs = require('fs');
const path = require('path');

const PRESET_SCHEMAS = {};
const PRESET_QUERIES = {
    "TPC-DS Benchmark": [],
    "Contoso Retail DW": []
};

// 1. TPC-DS Queries (store shared schema once in PRESET_SCHEMAS.tpcds)
const tpcdsSchemaPath = path.join(__dirname, 'tpcds_temp', 'schema', 'tpcds.sql');
if (fs.existsSync(tpcdsSchemaPath)) {
    PRESET_SCHEMAS.tpcds = fs.readFileSync(tpcdsSchemaPath, 'utf8').trim();
}

const tpcdsQueriesDir = path.join(__dirname, 'tpcds_temp', 'queries');
if (fs.existsSync(tpcdsQueriesDir)) {
    const files = fs.readdirSync(tpcdsQueriesDir).filter(f => f.endsWith('.sql'));
    files.sort((a, b) => {
        const numA = parseInt(a.replace('query_', '').replace('.sql', ''), 10);
        const numB = parseInt(b.replace('query_', '').replace('.sql', ''), 10);
        return numA - numB;
    });

    for (const file of files) {
        const sqlText = fs.readFileSync(path.join(tpcdsQueriesDir, file), 'utf8');
        const id = file.replace('.sql', '');
        PRESET_QUERIES["TPC-DS Benchmark"].push({
            id: `tpcds_${id}`,
            name: `TPC-DS ${id.replace('_', ' ').toUpperCase()}`,
            sqlText: sqlText.trim(),
            schemaId: 'tpcds'
        });
    }
}

// 2. Contoso Retail DW
const contosoPath = path.join(__dirname, 'contoso_full.sql');
if (fs.existsSync(contosoPath)) {
    PRESET_SCHEMAS.contoso = fs.readFileSync(contosoPath, 'utf8').trim();
    PRESET_QUERIES["Contoso Retail DW"].push({
        id: "contoso_full",
        name: "Contoso Retail DW (Schema)",
        sqlText: "SELECT * FROM FactOnlineSales;",
        schemaId: 'contoso'
    });
}

// 3. Output deduplicated presets.js and hydrate ddlText references at runtime
const outPath = path.join(__dirname, 'presets.js');
const jsCode = [
    `window.PRESET_SCHEMAS = ${JSON.stringify(PRESET_SCHEMAS)};`,
    `window.PRESET_QUERIES = ${JSON.stringify(PRESET_QUERIES, null, 2)};`,
    `Object.values(window.PRESET_QUERIES).forEach(function (group) {`,
    `  group.forEach(function (q) {`,
    `    if (q.schemaId && !q.ddlText) q.ddlText = window.PRESET_SCHEMAS[q.schemaId] || '';`,
    `  });`,
    `});`,
    ``
].join('\n');

fs.writeFileSync(outPath, jsCode, 'utf8');
console.log(`Built presets.js (${Math.round(Buffer.byteLength(jsCode, 'utf8') / 1024)} KB)`);
