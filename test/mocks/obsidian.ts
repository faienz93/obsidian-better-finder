/* eslint-disable @typescript-eslint/no-explicit-any */

export class TFile {}
export class TFolder {}
export class Component {}
export class Notice {
  constructor(_message?: string, _timeout?: number) {}
  setMessage(_message: string) {}
  hide() {}
}
export class Menu {}
export class Plugin {}
export class ItemView {}
export class SuggestModal {}
export class FileSystemAdapter {}
export class MarkdownRenderer {
  static render() { return Promise.resolve(); }
}

export const Platform = { isMobile: false };

export const setIcon = (_el: unknown, _icon: string): void => {};

export const getAllTags = (cache: any): string[] | null => cache?.tags ?? null;
export const loadPdfJs = async (): Promise<any> => ({});
