const fs = require('fs');
const out2 = JSON.parse(fs.readFileSync('out2.json', 'utf8'));

// Look at flows for main_query_output
console.log(out2.flows.filter(f => f.target === 'main_query_output'));

// Wait, the user might mean that the visualizer says "severe_weather_events" feeds into 	otal_monthly_rain?
