export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "body must be JSON" }, { status: 400 });
  }
  const message = (body as { input?: { message?: unknown } } | null)?.input?.message;
  if (typeof message !== "string") {
    return Response.json({ error: "input.message must be a string" }, { status: 400 });
  }
  console.log("[notify]", JSON.stringify(message));
  return Response.json({ sent: true, message });
}
