const fs = require('fs');
const path = require('path');

const PRESET_QUERIES = {
    "TPC-DS Benchmark": [],
    "Contoso Retail DW": []
};

// 1. TPC-DS Queries
console.log("Loading TPC-DS schema...");
const tpcdsSchemaPath = path.join(__dirname, 'tpcds_temp', 'schema', 'tpcds.sql');
let tpcdsDDL = "";
if (fs.existsSync(tpcdsSchemaPath)) {
    tpcdsDDL = fs.readFileSync(tpcdsSchemaPath, 'utf8');
} else {
    console.warn("tpcds.sql not found! Please ensure it exists.");
}

const tpcdsQueriesDir = path.join(__dirname, 'tpcds_temp', 'queries');
if (fs.existsSync(tpcdsQueriesDir)) {
    const files = fs.readdirSync(tpcdsQueriesDir).filter(f => f.endsWith('.sql'));
    
    // Sort files logically: query_1, query_2, ..., query_99
    files.sort((a, b) => {
        const numA = parseInt(a.replace('query_', '').replace('.sql', ''));
        const numB = parseInt(b.replace('query_', '').replace('.sql', ''));
        return numA - numB;
    });

    for (const file of files) {
        const sqlText = fs.readFileSync(path.join(tpcdsQueriesDir, file), 'utf8');
        const id = file.replace('.sql', '');
        PRESET_QUERIES["TPC-DS Benchmark"].push({
            id: `tpcds_${id}`,
            name: `TPC-DS ${id.replace('_', ' ').toUpperCase()}`,
            sqlText: sqlText.trim(),
            ddlText: tpcdsDDL.trim()
        });
    }
    console.log(`Loaded ${files.length} TPC-DS queries.`);
}

// 2. Contoso Retail DW
const contosoPath = path.join(__dirname, 'contoso_full.sql');
if (fs.existsSync(contosoPath)) {
    const contosoDDL = fs.readFileSync(contosoPath, 'utf8');
    PRESET_QUERIES["Contoso Retail DW"].push({
        id: "contoso_full",
        name: "Contoso Retail DW (Schema Only)",
        sqlText: "-- Write your queries against the Contoso schema here...\nSELECT * FROM FactOnlineSales;",
        ddlText: contosoDDL.trim()
    });
    console.log("Loaded Contoso schema.");
}

// 3. Output presets.js
const outPath = path.join(__dirname, 'presets.js');
const jsCode = `window.PRESET_QUERIES = ${JSON.stringify(PRESET_QUERIES, null, 2)};\n`;
fs.writeFileSync(outPath, jsCode, 'utf8');

console.log("Successfully built presets.js");
