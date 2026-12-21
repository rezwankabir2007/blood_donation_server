import { isSessionOutsideStore } from "../../api/state/session-source.mjs";
import { setSessionCookie } from "../../cookies/index.mjs";
// src/plugins/two-factor/session.ts
async function replaceSession(ctx, session, user) {
	if (await isSessionOutsideStore(session.token)) return session;
	const newSession = await ctx.context.internalAdapter.createSession(user.id, false, session);
	await setSessionCookie(ctx, {
		session: newSession,
		user
	});
	await ctx.context.internalAdapter.deleteSession(session.token);
	return newSession;
}
export { replaceSession };
