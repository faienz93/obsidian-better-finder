import { TFile } from "obsidian";

/**
 * The text of a canvas's text nodes, group labels and edge labels, one per line so that words of
 * different nodes never run together. File and link nodes, ids, colours, positions and JSON keys
 * are not words anybody wrote. A canvas that is not valid JSON, such as one just created and still
 * empty, has an empty Text.
 */
export function canvasText(content: string): string {
  let data;

  try {
    data = JSON.parse(content);
  } catch {
    return '';
  }

  const nodes: CanvasNode[] = Array.isArray(data?.nodes) ? data.nodes : [];
  const edges: CanvasEdge[] = Array.isArray(data?.edges) ? data.edges : [];
  const texts = [...nodes.map(nodeText), ...edges.map(edge => edge?.label)];

  return texts.filter((text): text is string => typeof text === 'string' && text !== '').join('\n');
}

export interface CanvasNode {
  type?: string;
  text?: unknown;
  label?: unknown;
}

export interface CanvasEdge {
  label?: unknown;
}/** A canvas is a `.canvas` file, in any case. */

export function isCanvas(file: TFile): boolean {
  return file.extension.toLowerCase() === 'canvas';
}/** The words a person wrote on one node: a text node's text, a group's label. */

export function nodeText(node: CanvasNode): unknown {
  if (node?.type === 'text') return node.text;

  if (node?.type === 'group') return node.label;

  return undefined;
}
