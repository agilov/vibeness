/// <reference types="vite/client" />

declare module 'virtual:vibeness-web-sdk' {
  export type WebToolPageApi = import('./web-sdk').WebToolPageApi;
  export type WebToolServerApi = import('./web-sdk').WebToolServerApi;
  export type WebToolStorageApi = import('./web-sdk').WebToolStorageApi;
  export type WebToolUiKit = import('./web-sdk').WebToolUiKit;
  export type WebToolContext = import('./web-sdk').WebToolContext;
  export type WebToolDefinition = import('./web-sdk').WebToolDefinition;

  export { useCallback, useEffect, useMemo, useRef, useState } from 'react';
  export function defineTool(def: WebToolDefinition): WebToolDefinition;
  export const WEB_TOOL_UI: WebToolUiKit;
}

declare module 'virtual:vibeness-web-registry' {
  export interface LoadedWebTool {
    meta: import('../core/types').WebToolMeta;
    definition: import('./web-sdk').WebToolDefinition | null;
  }

  export const webTools: LoadedWebTool[];
  export default webTools;
}
