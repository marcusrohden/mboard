/** A PNG that Vite inlines into the main bundle, imported as its `data:image/png;base64,…` URL. */
declare module '*.png?inline' {
  const dataUrl: string;
  export default dataUrl;
}
