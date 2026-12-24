import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * The web copy of the contract must begin with the API's contract, character for character, so
 * the page and the API cannot drift apart (the same idea as the other *-contract checks).
 */
describe('Management Dashboard: the contract is the same on both sides', () => {
  const api = join(__dirname, '../../src/intelligence/intelligence.contract.ts');
  const web = join(__dirname, '../../../web/src/api/intelligence.ts');

  it('web/src/api/intelligence.ts starts with the exact text of api/src/intelligence/intelligence.contract.ts', () => {
    const contract = readFileSync(api, 'utf8').replace(/\r\n/g, '\n');
    if (!existsSync(web)) {
      throw new Error('web/src/api/intelligence.ts is missing: it must start with a copy of api/src/intelligence/intelligence.contract.ts.');
    }
    const page = readFileSync(web, 'utf8').replace(/\r\n/g, '\n');
    if (!page.startsWith(contract)) {
      let i = 0;
      while (i < contract.length && contract[i] === page[i]) i++;
      const line = contract.slice(0, i).split('\n').length;
      throw new Error(
        `web/src/api/intelligence.ts does not start with api/src/intelligence/intelligence.contract.ts: they part at line ${line} `
        + `(contract: ${JSON.stringify(contract.slice(i, i + 60))}, web: ${JSON.stringify(page.slice(i, i + 60))}). Copy the contract to the top of the web file again.`,
      );
    }
  });
});
