/** Browser stand-in for next/server: route handlers only use NextResponse helpers. */
export class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse {
    const headers = new Headers(init?.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new NextResponse(JSON.stringify(body), { ...init, headers });
  }
  static redirect(url: string | URL, init?: number | ResponseInit): NextResponse {
    const status = typeof init === "number" ? init : (init?.status ?? 307);
    return new NextResponse(null, { status, headers: { location: String(url) } });
  }
  static next(): NextResponse {
    return new NextResponse(null, { status: 200 });
  }
}
export type NextRequest = Request & { nextUrl: URL };
