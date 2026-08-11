const { execSync } = require('child_process');
try {
    const diff = execSync('git diff --no-index out1.json out2.json', { encoding: 'utf8' });
    console.log(diff);
} catch (e) {
    console.log(e.stdout);
}
