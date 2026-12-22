# AGENTS.md

- Branch: `Qwen4` only. Every commit and push lands there.
- Work loop: take the first item in work.md, implement it, verify (npm test when relevant), delete that item from work.md, then append one new candidate item to the bottom of the list.
- work.md holds only open candidates. Do not keep a "Done" section or any list of completed work at the bottom.
