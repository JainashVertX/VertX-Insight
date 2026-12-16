// Ontwikkelhulp: tekent de automatische layout van een flow-JSON als SVG,
// zonder browser of bpmn-js. Gebruik: npx tsx scripts/preview.ts <flow.json> [uit.svg]
import { readFileSync, writeFileSync } from 'node:fs';
import { layoutFlow, normalizeFlow, prepareForDiagram } from '../src/core';

const [input, output = 'preview.svg'] = process.argv.slice(2);
if (!input) {
  console.error('Gebruik: npx tsx scripts/preview.ts <flow.json> [uit.svg]');
  process.exit(1);
}
const { flow: normalized, issues } = normalizeFlow(JSON.parse(readFileSync(input, 'utf8')));
const flow = prepareForDiagram(normalized);
for (const i of issues) console.warn(`[${i.level}] ${i.message}`);
const l = layoutFlow(flow);
const W = l.pool.x + l.pool.width + 40;
const H = l.pool.y + l.pool.height + 40;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg: string[] = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial" font-size="12">`,
  `<rect width="100%" height="100%" fill="white"/>`,
  `<defs><marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z"/></marker></defs>`,
  `<rect x="${l.pool.x}" y="${l.pool.y}" width="${l.pool.width}" height="${l.pool.height}" fill="none" stroke="#333"/>`,
];
for (const lane of l.lanes) {
  const b = lane.bounds;
  svg.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="none" stroke="#999"/>`);
  svg.push(`<text x="${b.x + 18}" y="${b.y + b.height / 2}" transform="rotate(-90 ${b.x + 18} ${b.y + b.height / 2})" text-anchor="middle">${esc(lane.name)}</text>`);
}
for (const e of l.edges) {
  svg.push(`<polyline points="${e.waypoints.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="#333" marker-end="url(#a)"/>`);
  if (e.label && e.labelBounds) svg.push(`<text x="${e.labelBounds.x}" y="${e.labelBounds.y + 11}" fill="#555">${esc(e.label)}</text>`);
}
for (const s of flow.steps) {
  const b = l.shapes[s.id];
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  if (s.kind === 'task') {
    svg.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="10" fill="#fff" stroke="#333"/>`);
    svg.push(`<text x="${cx}" y="${cy + 4}" text-anchor="middle">${esc(s.label.slice(0, 20))}</text>`);
  } else if (s.kind === 'gateway') {
    svg.push(`<polygon points="${cx},${b.y} ${b.x + b.width},${cy} ${cx},${b.y + b.height} ${b.x},${cy}" fill="#fff" stroke="#333"/>`);
  } else {
    svg.push(`<circle cx="${cx}" cy="${cy}" r="${b.width / 2}" fill="#fff" stroke="#333" stroke-width="${s.kind === 'end' ? 3 : 1}"/>`);
  }
  const lb = l.labels[s.id];
  if (lb) svg.push(`<text x="${lb.x + lb.width / 2}" y="${lb.y + 11}" text-anchor="middle" fill="#555">${esc(s.label.slice(0, 22))}</text>`);
}
svg.push('</svg>');
writeFileSync(output, svg.join('\n'));
console.log(`Geschreven: ${output}`);
