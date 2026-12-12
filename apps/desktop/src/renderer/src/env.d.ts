/// <reference types="vite/client" />
import type { DispatchApi } from "../../preload/api-types";

declare global {
  interface Window {
    api: DispatchApi;
  }
}

declare module "*.module.css" {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
