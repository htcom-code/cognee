import localFetch from "@/modules/instances/localFetch";

/** The signed-in person's id, or null when the server does not say. */
export default async function getMyUserId(): Promise<string | null> {
  const user: { id?: string } = await (await localFetch("/v1/users/me")).json();
  return user.id ?? null;
}
