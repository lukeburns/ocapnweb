# Security

ocapnweb is experimental and has had no security review. Do not rely on it to
protect anything that matters yet. The known limits are listed in the README
under "What is not supported".

## Reporting a problem

Report privately, through "Report a vulnerability" on the Security tab of the
GitHub repository. Please do not open a public issue for something that lets
code or a peer do more than the references it holds should allow.

Useful reports say which of these was crossed:

- a holder of a ref reached a method, object or data the exporter did not
  pass to it;
- a value crossed the wire, or was refused, in a way the README's table does
  not describe;
- code confined in a `Compartment` under lockdown reached anything beyond the
  refs it was given;
- a peer was accepted without holding the key in its designator.

## Not this package

Problems in message transport, handoffs, cryptography or serialization
usually belong to `@endo/ocapn` or SES. Report those to the Endo project:
https://github.com/endojs/endo/security
