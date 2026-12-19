// OFFLINE-TYPECHECK STUB — minimal, deliberately loose declarations. NOT the real library types.
declare module '@supabase/supabase-js' {
  export interface User { id: string; email?: string; [k: string]: any }
  export interface Session { access_token: string; user: User; [k: string]: any }
  export interface PostgrestError { message: string; code: string; details: string; hint: string }
  export interface Result<T> { data: T | null; error: PostgrestError | null; count: number | null; status: number; statusText: string }
  export interface Builder<Row = any> extends PromiseLike<Result<Row[]>> {
    select(columns?: string, opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): Builder<Row>;
    insert(values: any, opts?: any): Builder<Row>;
    update(values: any, opts?: any): Builder<Row>;
    upsert(values: any, opts?: any): Builder<Row>;
    delete(opts?: any): Builder<Row>;
    eq(c: string, v: any): Builder<Row>; neq(c: string, v: any): Builder<Row>;
    gt(c: string, v: any): Builder<Row>; gte(c: string, v: any): Builder<Row>;
    lt(c: string, v: any): Builder<Row>; lte(c: string, v: any): Builder<Row>;
    in(c: string, v: readonly any[]): Builder<Row>; is(c: string, v: any): Builder<Row>;
    contains(c: string, v: any): Builder<Row>; not(c: string, op: string, v: any): Builder<Row>;
    or(filters: string, opts?: any): Builder<Row>;
    order(c: string, opts?: { ascending?: boolean; nullsFirst?: boolean }): Builder<Row>;
    limit(n: number): Builder<Row>; range(from: number, to: number): Builder<Row>;
    single(): PromiseLike<Result<Row>>;
    maybeSingle(): PromiseLike<Result<Row | null>>;
  }
  export interface RpcBuilder extends PromiseLike<Result<any>> { single(): PromiseLike<Result<any>>; maybeSingle(): PromiseLike<Result<any>> }
  export interface RealtimeChannel { on(type: 'postgres_changes', filter: { event: string; schema: string; table: string }, callback: (...args: any[]) => void): RealtimeChannel; subscribe(): RealtimeChannel }
  export interface SupabaseClient {
    from(table: string): Builder<any>;
    channel(name: string): RealtimeChannel;
    removeChannel(channel: RealtimeChannel): Promise<'ok'|'timed out'|'error'>;
    rpc(fn: string, args?: Record<string, unknown>, opts?: any): RpcBuilder;
    auth: {
      getSession(): Promise<{ data: { session: Session | null }; error: Error | null }>;
      getUser(): Promise<{ data: { user: User | null }; error: Error | null }>;
      signInWithPassword(c: { email: string; password: string }): Promise<{ data: any; error: Error | null }>;
      signOut(options?: { scope?: 'global' | 'local' | 'others' }): Promise<{ error: Error | null }>;
      onAuthStateChange(cb: (event: string, session: Session | null) => void): { data: { subscription: { unsubscribe(): void } } };
    };
    storage: { from(bucket: string): { upload(path: string, body: File | Blob, opts?: any): Promise<{ data: any; error: Error | null }> } };
  }
  export function createClient(url: string, key: string, options?: any): SupabaseClient;
}
