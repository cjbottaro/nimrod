declare module 'babel-preset-solid' {
  const solid: (context: unknown, options?: { generate: 'dom'; delegateEvents: boolean }) => {
    plugins: import('@babel/core').PluginItem[];
  };
  export default solid;
}
