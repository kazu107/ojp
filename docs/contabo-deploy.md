# Contabo production deployments

The public repository and GitHub Actions are the release authority, not a public deployment endpoint. The VPS checks for a successful `Judge Checks` push run and a successful `Authorize release` job in `Contabo deployment` for the exact current `main` SHA. The VPS uses GitHub's public endpoints. No production credentials, SSH keys or Coolify API secrets are stored in GitHub.

For Web and database outage notifications, see [the independent Discord uptime monitor](discord-uptime-monitor.md).

- Push to `main` as usual. `Confirm live origin` in GitHub Actions passes only once a fresh public HTTPS response identifies the exact commit.
- The VPS builds the image without production secrets, verifies Web startup using the rehearsal DB and runs toolchain checks against the candidate isolated worker. A failed build/probe does not change production.
- The worker and Web are switched together, with a brief write gate. Active contests or nonempty queues defer the switch. A failure before reopening public traffic restores the last healthy service and worker.
- Updates to `prisma/` or `prisma.config.ts` require a reviewed manual deployment. The timer never runs a production schema migration.
- Use `journalctl -u ojp-autodeploy -n 100` for deployment status and `/var/lib/ojp-autodeploy/releases/<commit>/` for candidate build and diagnostic logs. The running commit is recorded in `/var/lib/ojp-autodeploy/current-sha`. If the write gate cannot safely be released after a failed rollback, inspect `needs-recovery` and the recorded previous compose, worker and route files before intervening.
- The deployer keeps the current worker filesystem and the exact previous one for rollback. After a successful switch (also when the timer finds an already-current release), it removes only verified older unreferenced worker roots. It skips newer prepared candidates and never prunes Docker images, volumes, databases, or backups. The timer still needs more than 18,000 MiB to prepare a new release.
- To review or perform the same cleanup without switching a release, run `/usr/local/libexec/ojp-autodeploy --plan-worker-prune` or `--prune-workers`. Both use the deployment lock. The worker's unit should fail closed if its active RootDirectory drop-in is missing; do not leave a fixed historical worker root in the base unit.
- Keeping the previous worker root is not a complete rollback by itself: the matching Web image must also be available. Worker cleanup does not change Docker image retention.

Stage the reviewed files from `ops/contabo/` on the VPS instead of running a freshly fetched deployment script as root. Install `worker-retention.sh` at `/usr/local/libexec/ojp-worker-retention.sh` before upgrading the deployer. Updating application source is separate from updating these privileged scripts. Coolify's temporary API access is local to the VPS; the token is created for the installed production service operation and revoked afterward.
