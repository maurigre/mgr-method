<!-- mgr-spec-format: 2 -->
# Technical spec — <feature>

<!-- The marker above declares the format: with it, the MGR runtime's `spec validate` (see the `spec-create` skill) checks the acceptance
     criteria, the external inputs and the premises. Criteria are identified by `CA-<n>`, which is what a reproval cites; the text is
     written in the user's language. -->

## Solution overview
## Technical decisions and trade-offs
<!-- each decision: respects the constitution OR justified override; cites the project pattern -->
## Domain changes
## Database changes
<!-- migrations, full DDL -->
## Contract changes
<!-- endpoints with full request/response; flag breaking changes -->
## Events
## Integrations
## Configuration changes
## Test impact

## External inputs and adverse states
<!-- one `IN-<n> [<class>]` per external input, each state of its classes closed by an outcome and a `CA-<n>`, or by `limit: <reason>`;
     with no external input, write only `**IN-none:** <reason>`. One `PM-<n>` per unread premise about a third-party tool. -->

**IN-1 [disk]:** <the external input the change reads>
- **disk/absent:** <what happens> (CA-1)
- **disk/unexpected-type:** <what happens> (CA-1)
- **disk/no-permission:** <what happens> (CA-1)
- **disk/ancestor-swapped:** <what happens> (CA-1)

**PM-1:** <premise about a third-party tool> — <source to read or command to run>

## Testable acceptance criteria

- [ ] **CA-1:** <observable outcome — what is true when this is done>
- [ ] **CA-2:** <another one>

**Related ADRs:** <links, when there is an architectural change>
