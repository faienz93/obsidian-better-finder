import { QueryReader, QueryToken } from "./types";

export class ExcalidrawFilter extends QueryReader<'fileTypes'> {
  readonly label = 'excalidraw';
  readonly desc = 'Excalidraw';
  readonly field = 'fileTypes';
  readonly keywords = ['excalidraw'];

  read(_token: QueryToken, fileTypes: string[]): string[] {
    return [...new Set([...fileTypes, 'excalidraw'])];
  }
}
