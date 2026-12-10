// Declarations for the type check (npm run typecheck): things esbuild provides that TypeScript cannot see.
declare module '*.css'
declare module 'virtual:maplibre-worker' { const code: string; export default code }
declare module 'virtual:samples' { const files: Record<string, string> | null; export default files }
declare const __DEV__: boolean
interface Window { burnparquet: unknown; showDirectoryPicker?: () => Promise<any>; launchQueue?: { setConsumer(fn: (params: { files: FileSystemFileHandle[] }) => void): void } }
