// Bun's bundler serves .svg imports as hashed asset URLs (file loader).
declare module '*.svg' {
  const url: string;
  export default url;
}
