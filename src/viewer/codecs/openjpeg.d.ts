// Типы для чистой JS-сборки OpenJPEG из @cornerstonejs/codec-openjpeg (фабрика модуля Emscripten)
declare module '@cornerstonejs/codec-openjpeg/decode' {
  const factory: () => Promise<unknown>;
  export default factory;
}
