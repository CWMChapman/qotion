import type { ReactElement } from "react";
import { Link } from "../../../common/routing/index.ts";

export interface ClientHeaderProps {
  clientName: string;
  redirectHost: string;
  email: string;
  signInHref: string;
}

/** Displays the requesting MCP client name, redirect host, and active account with switch link. */
export function ClientHeader({
  clientName,
  redirectHost,
  email,
  signInHref,
}: ClientHeaderProps): ReactElement {
  return (
    <header>
      <h1 className="oauth-consent__title" id="oauth-consent-title">
        {clientName} wants to read and change pages and databases in the workspaces you select
      </h1>
      <p className="oauth-consent__redirect">Redirects to {redirectHost}</p>
      <div className="oauth-consent__account">
        <span>Signed in as {email}</span>
        <Link to={signInHref} className="oauth-consent__switch">
          Use another account
        </Link>
      </div>
    </header>
  );
}
