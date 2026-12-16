<!-- What changed and why. -->

Work task: <!-- Optional. The ref of the Work task this does, such as 73, with no # so GitHub doesn't link it to pull request 73. Delete the line if there is none. -->

- [ ] Changed a setup step, a screen people follow, or a message they see? Update its help page in `src/components/help/pages/` (`src/lib/help/help.test.ts` checks the links, sections and quoted messages).
- [ ] Learning: `<kind>`: own, gap or none, and why (learns and fleet only come in later steps, ADR-0017). Each new choice YouGrow makes for a brand has its line in `src/lib/loops/registry.ts`. Run `npm run ontology:doc` and paste the Learning section's diff from `docs/ONTOLOGY.md` with its Not learning count.
- [ ] Added a feature switch? List it in `src/lib/switches/switches.json` with its group, date, kind (a `release` switch also needs a review date at most 90 days ahead) and what it turns on (`npm test` checks it).
- [ ] Changed what Vizzy is or reads (its code in `agents/root_agent`, its `requirements.txt`, a world or the envelope)? On a branch rebased onto `dev`, so it runs with dev's runner, run `npm run eval:vizzy -- --profile pr --project <dev project id>`, commit the scorecard it writes and paste its summary line here. Changed the test set's runner or sets instead? The same run, in a pull request of its own. Outside contributors: run it with your own Gemini access (`GEMINI_API_KEY`, no `--project`); a maintainer runs it again after reading the diff.
- [ ] First contribution? Sign the CLA (`docs/cla/individual.md`). The CLA check says if anything is missing.
