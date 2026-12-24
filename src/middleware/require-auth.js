import { getAuth } from "../config/auth.js";

export async function requireAuth(req, res, next) {
  try {
    const session = await getAuth().api.getSession({
      headers: new Headers(req.headers),
    });
    if (!session?.user) {
      return res.status(401).json({
        error: "Unauthorized",
        message: "A valid Lifeline session is required.",
      });
    }
    req.user = session.user;
    req.session = session.session;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        error: "Forbidden",
        message: "Your account does not have permission to perform this action.",
      });
    }
    if (req.user.isBlocked) {
      return res.status(403).json({
        error: "Forbidden",
        message: "This account has been blocked.",
      });
    }
    return next();
  };
}

export function requireUnblocked(req, res, next) {
  if (req.user?.isBlocked) {
    // The caller is authenticated but not permitted: 403, not 401, so the
    // client does not misreport this as an expired session.
    return res.status(403).json({
      error: "Forbidden",
      message: "This account has been blocked.",
    });
  }
  return next();
}
