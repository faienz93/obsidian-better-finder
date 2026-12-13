import { TFile } from "obsidian";

const COMMENT = /<!--[\s\S]*?-->/g;
// A self-closing <text/> is empty: matching it as an opening tag would read up to the next </text>.
const TEXT_ELEMENT = /<text\b(?:[^>]*[^/>])?>([\s\S]*?)<\/text>/g;
const CDATA = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
const TAG = /<\/?[a-z][^<>]*>/gi;
const ENTITY = /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi;
const MAX_CODE_POINT = 0x10ffff;
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function isSvg(file: TFile): boolean {
  return file.extension.toLowerCase() === 'svg';
}

/**
 * The content of the `<text>` elements of an SVG and their `<tspan>` children, one element per
 * line. A `<tspan>` is usually a line of its own, so its boundaries separate words. Attributes, path
 * data, titles and descriptions are not words drawn on the image.
 */
export function svgText(content: string): string {
  return [...content.replace(COMMENT, '').matchAll(TEXT_ELEMENT)]
    .map(match => decodeEntities(match[1].replace(CDATA, '$1').replace(TAG, ' ')).replace(/\s+/g, ' ').trim())
    .filter(text => text !== '')
    .join('\n');
}

function decodeEntities(text: string): string {
  return text.replace(ENTITY, (entity, decimal, hex, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()];

    const codePoint = decimal ? Number(decimal) : parseInt(hex, 16);

    // An invalid reference is left as written: throwing would drop the whole file from the Index.
    return codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : entity;
  });
}
