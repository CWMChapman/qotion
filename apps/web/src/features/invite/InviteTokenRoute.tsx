import { useEffect, type ReactElement } from "react";
import { navigate } from "../../common/routing/index.ts";
import { stashToken } from "./pendingToken.ts";

export interface InviteTokenRouteProps {
  token: string;
}

/** Stashes `/invite/:token` into `sessionStorage` on mount and strips the token from the URL. */
export function InviteTokenRoute({ token }: InviteTokenRouteProps): ReactElement | null {
  useEffect(() => {
    if (token.length > 0) {
      stashToken(token);
    }
    navigate("/invite", { replace: true });
  }, [token]);

  return null;
}
