/**
 * Salvaged directly from Gearbox2D.
 * BufferView provides a way to access a typed array with a fixed SoA stride:
 * offset * stride + index.
 */
export class BufferView<T extends Float32Array | Int32Array> {
  constructor(
    public data: T,
    public readonly stride: number,
  ) {}

  protected getIndexOffset(index: number, offset: number): number {
    return offset * this.stride + index;
  }

  get(index: number, offset: number): number {
    return this.data[this.getIndexOffset(index, offset)];
  }

  set(index: number, offset: number, value: number): void {
    this.data[this.getIndexOffset(index, offset)] = value;
  }

  add(index: number, offset: number, value: number): void {
    this.data[this.getIndexOffset(index, offset)] += value;
  }
}

/**
 * RowView provides a localized view into a single object row within a SoA BufferView.
 * Uses getters so heap-growth view refreshes and swap-and-pop slot moves stay transparent.
 */
export class RowView<T extends Float32Array | Int32Array> {
  constructor(
    private getBuffer: () => T,
    private readonly stride: number,
    private getIndex: () => number,
  ) {}

  private getIndexOffset(offset: number): number {
    return offset * this.stride + this.getIndex();
  }

  get(offset: number): number {
    return this.getBuffer()[this.getIndexOffset(offset)];
  }

  set(offset: number, value: number): void {
    this.getBuffer()[this.getIndexOffset(offset)] = value;
  }

  add(offset: number, value: number): void {
    this.getBuffer()[this.getIndexOffset(offset)] += value;
  }
}
