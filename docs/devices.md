# Devices

[← README](../README.md) · [All docs](../README.md#documentation)

**Devices** in the rail is where you sign in another phone or computer without typing
the access token, and where you see and sign out the ones that are signed in.

## Signing in another device

For direct access from another device on your network, set `CLACK_HOST=0.0.0.0` in
`.env` and restart Clack (with Docker, run `docker compose up -d`). The default
listen address is local to the server computer.

**Show sign-in code** puts up a QR code. Scan it with the other device's camera app and
the browser opens Clack already signed in, with nothing to type. Each code:

- signs in one device, once, and is used up the moment it does,
- stops working after two minutes, or as soon as you press **Done** or go to another
  page in Clack,
- is replaced when you press **New code**.

When the other device has signed in, the page says which device it was. If that message
appears when you did not scan anything, someone else used the code: sign that device out
below.

The QR code holds an address and the code, as `http://<address>:4317/#pair=<code>`. If
the server can be reached at more than one address, pick the one the other device can
reach (usually the one starting with `192.168.`). A page opened at `localhost` can't
put that address in a code, so open Clack at the computer's network address instead,
or set `CLACK_URL` (see [Configuration](configuration.md)). In [Docker](docker.md) the
server can't see the host's addresses, so it relies on the address the page is open at,
or on `CLACK_URL`. When neither gives one, as with a page at `localhost` in Docker, the
page asks you to type the address other devices use (`192.168.1.20` is enough; the port
is the page's own) and remembers it in that browser. **Change** next to it forgets it.

The QR code is drawn in the browser. Neither the code nor the address is sent to a QR
service.

## The code printed at startup

When a reachable address is available, the server prints a sign-in QR code
in the terminal next to the access token. It works the same way, but for ten minutes.
In Docker it is printed (`docker compose logs clack`) only when `CLACK_URL` is set,
since the container does not know the host's address otherwise.

The access token still works everywhere, as before.

## Signed-in devices

Below the code, **Signed-in devices** lists every browser that is signed in. Each one is
named after its system and browser (such as "iPhone · Safari") until you **Rename** it,
and shows when it was last active and how it signed in: with the access token, with a
sign-in code, or before devices were listed.

**Sign out** on a device ends its sign-in at once, even if it has Clack open right now:
it drops back to the sign-in form. **Sign out of clack** in your picture's menu does the
same for the device you are on.

Changing the access token still signs every device out at once.

The [desktop app](desktop.md) shows up as a device of its own. Signed out, it signs
itself in again with the token the next time it starts.

## Upgrading from an older Clack

Before devices were listed, every browser had the same sign-in cookie. Browsers signed
in that way stay signed in, and each one gets a sign-in of its own the next time it
opens Clack. It then shows up in the list, signed in "before devices were listed". See
[Security](security.md#devices-and-sign-in-codes) for what that means for the old
cookie.

## In the log

Every sign-in, sign-out, rename, sign-in code shown, and refused attempt is recorded in
the [activity log](usage-and-tools.md#activity-log) under **Sign-ins**, with the device
and the network address it came from.
