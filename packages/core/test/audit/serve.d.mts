export function hotelCsp(headers: string): string;
export function startServer(options: { base: string; headersFile: string }): Promise<{
  origin: string;
  csp: string;
  close: () => Promise<void>;
}>;
