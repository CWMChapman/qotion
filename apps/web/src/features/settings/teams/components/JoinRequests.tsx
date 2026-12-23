import type { ReactElement } from "react";
import type { TeamJoinRequest, UserId } from "@tn/core/contracts";

interface JoinRequestsProps {
  requests: readonly TeamJoinRequest[];
  onApprove: (userId: UserId) => Promise<void>;
  onDeny: (userId: UserId) => Promise<void>;
}

/** Pending join requests for a closed teamspace with Approve / Deny actions. */
export function JoinRequests({ requests, onApprove, onDeny }: JoinRequestsProps): ReactElement {
  return (
    <section className="join-requests">
      <h3 className="join-requests__heading">Join requests</h3>
      {requests.length === 0 ? (
        <p className="join-requests__empty">No pending join requests.</p>
      ) : (
        <ul className="join-requests__list">
          {requests.map((req) => (
            <li key={req.userId} className="join-requests__row">
              <span className="join-requests__name">{req.name}</span>
              <div className="join-requests__actions">
                <button
                  type="button"
                  className="join-requests__btn join-requests__btn--primary"
                  onClick={() => void onApprove(req.userId)}
                >
                  Approve
                </button>
                <button type="button" className="join-requests__btn" onClick={() => void onDeny(req.userId)}>
                  Deny
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
