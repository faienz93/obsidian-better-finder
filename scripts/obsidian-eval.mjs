import { evaluate } from './obsidian-cdp.mjs';

const expression = process.argv[2];

if (!expression) {
  console.error('Usage: node scripts/obsidian-eval.mjs "<expression>"');
  process.exit(2);
}

try {
  console.log(JSON.stringify(await evaluate(expression), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
