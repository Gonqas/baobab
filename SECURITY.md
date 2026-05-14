# Security Policy

Baobab is designed for trusted local networks. The default setup is not intended to be exposed directly to the public internet.

## Supported Versions

Security fixes are accepted for the current `main` branch.

## Reporting a Vulnerability

Please open a private security advisory on GitHub if available, or contact the maintainers privately before publishing details.

Include:

- affected version or commit;
- operating system;
- whether the app is running locally, on a LAN, or behind a reverse proxy;
- reproduction steps;
- expected and actual behavior.

## Deployment Guidance

Before exposing Baobab outside a trusted LAN:

- use HTTPS behind a reverse proxy;
- change the default admin user and password;
- set a long random `SESSION_SECRET`;
- restrict access to `/admin`;
- review `CORS_ORIGIN`;
- keep uploaded media folders private except for the intended `/media` route;
- keep backups outside public web roots.

The TV player endpoint can be public inside a local network, but screen keys should still be hard to guess.
