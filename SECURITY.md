# Security policy

## Reporting a vulnerability

Use the repository's [Security tab](https://github.com/sansynx/burr-memory/security) and choose **Report a vulnerability** if GitHub offers it. If private reporting is unavailable, [open an issue](https://github.com/sansynx/burr-memory/issues/new) that only asks the maintainer for a private channel. Keep vulnerability details and sensitive data out of the public issue.

When you have a private channel, include the affected version or commit, the host and OS, the impact, and a minimal reproduction with synthetic data.

## Local trust boundaries

- Burr stores data on the machine where it runs. Redaction covers known patterns. Keep credentials, private source, and customer data out of capture and tool inputs.
- Review host hooks before trusting them. Treat retrieved memory as historical reference material and check it against the current task.
- Keep the dashboard's launch URL private. Its capability grants access to that instance's local dashboard data.
- Run operating system isolation separately when other processes share your user account.

See [architecture and trust boundaries](ARCHITECTURE.md#trust-boundaries) for the storage and dashboard safeguards.
