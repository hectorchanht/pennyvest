import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// `wrangler deploy` detaches a custom domain that is missing from wrangler.jsonc,
// so a dropped line here takes the site down on the next push to main.
const HOSTS = ['pennyvest.space', 'pennyvest.dawnstudio.app'];

const read = (file: string) =>
  readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

it('wrangler.jsonc attaches every host we serve as a custom domain', () => {
  const config = read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '');
  const attached = [
    ...config.matchAll(/"pattern":\s*"([^"]+)",\s*"custom_domain":\s*true/g),
  ].map((m) => m[1]);
  expect(attached.sort()).toEqual([...HOSTS].sort());
});

it('the deploy live gate checks every host we serve', () => {
  const checked = read('.github/workflows/deploy.yml').match(/for h in ([^;]+);/)?.[1];
  expect(checked?.trim().split(/\s+/).sort()).toEqual([...HOSTS].sort());
});
