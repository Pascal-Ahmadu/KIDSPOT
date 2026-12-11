import { finishJob, helperAuthorised } from "@/lib/printer";

export const dynamic = "force-dynamic";

/** The helper reports how a print went: { ok: true } or { ok: false, error: "..." }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await helperAuthorised(request.headers.get("authorization")))) return new Response("Unauthorised", { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return new Response("Bad id", { status: 400 });
  let body: { ok?: boolean; error?: string } = {};
  try {
    body = await request.json();
  } catch {}
  await finishJob(id, body.ok === true, typeof body.error === "string" ? body.error : undefined);
  return new Response(null, { status: 204 });
}
