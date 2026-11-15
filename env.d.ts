/// <reference types="vite/client" />
/// <reference types="@react-router/node" />

export {}; // makes this file a module, so the block below augments React instead of replacing it

// App Bridge's <s-app-nav> is declared on the global JSX namespace; React 19 reads React.JSX.
declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "s-app-nav": { children?: import("react").ReactNode };
    }
  }
}
