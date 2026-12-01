/** segmentit 没有官方类型声明，给它一个最小签名 */
declare module 'segmentit' {
  export class Segment {
    use(modules: unknown[]): this
    loadDict(dict: string | string[]): this
    loadSynonymDict(dict: unknown): this
    loadStopwordDict(dict: unknown): this
    doSegment(text: string, options?: { simple?: boolean }): string[]
  }
  export function useDefault(segment: Segment): Segment
}
