# Replace login attempts

Goal: a new scan request automatically supersedes the same operator/store's unfinished attempt, even across sites. Preserve completed accounts and other operators' attempts.

- Add acknowledged cancellation to visible helpers and the login agent. Do not release a slot until the old process has stopped and its session is cleared.
- Serialize starts per operator/store; cancel old attempts before new reservation, with late identity/confirm results unable to revive them.
- Replace old dialogs, show selected site and preparation progress, keep explicit refresh available.
- Test cancellation, pending requests, concurrent replacement and failed cancellation; deploy with backup and verify repeated site switching by computer use.
