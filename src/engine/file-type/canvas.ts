import { TFile } from "obsidian";

export interface CanvasNode {
  type?: string;
  text?: unknown;
  label?: unknown;
}

export interface CanvasEdge {
  label?: unknown;
}

/**
 * A canvas read once from its JSON. A canvas that is not valid JSON, such as one just created and
 * still empty, has no nodes and no edges.
 */
export class Canvas {
  private readonly nodes: CanvasNode[] = [];
  private readonly edges: CanvasEdge[] = [];

  constructor(content: string) {
    let data;

    try {
      data = JSON.parse(content);
    } catch {
      return;
    }

    if (Array.isArray(data?.nodes)) this.nodes = data.nodes;

    if (Array.isArray(data?.edges)) this.edges = data.edges;
  }

  /**
   * The text of its text nodes, group labels and edge labels, one per line so that words of
   * different nodes never run together. File and link nodes, ids, colours, positions and JSON keys
   * are not words anybody wrote.
   */
  get text(): string {
    const texts = [...this.nodes.map(node => this.nodeText(node)), ...this.edges.map(edge => edge?.label)];

    return texts.filter((text): text is string => typeof text === 'string' && text !== '').join('\n');
  }

  private nodeText(node: CanvasNode): unknown {
    if (node?.type === 'text') return node.text;

    if (node?.type === 'group') return node.label;

    return undefined;
  }
}

export function isCanvas(file: TFile): boolean {
  return file.extension.toLowerCase() === 'canvas';
}
