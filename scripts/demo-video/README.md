# Demo video

Produces `media/compliance-curve-demo.mp4`: the local demo flow clicked through in Chrome, with an ElevenLabs voiceover and burned-in captions. The flow: verified buy, cap and transfer rejections, verification and approval, a restricted country, creating a small launch, selling it out so it settles, and switching to the official OpenFour look. Scenes and narration are in `scenes.json`.

1. Local stack running: `npx hardhat node`, `npm run local:up`, `npm --prefix frontend run dev` (port 5173), on a clean chain.
2. `tts.py`: narration per scene from `scenes.json` (Roger voice). Needs `ELEVEN_LABS_API` in the environment (`set -a; source .env; set +a`). Existing clips in `tts/` are reused; pass scene ids to regenerate only those.
3. `record.py`: drives the app with Playwright and captures CDP screencast frames plus scene start times. It makes real transactions, so snapshot the chain first (`evm_snapshot`) and `evm_revert` before a retake. `CHROME` points at agent-browser's Chrome for Testing; change it if needed.
4. `assemble.py`: frames to 30 fps H.264 at 1600x900, narration placed at each scene's start, loudness normalised to -16 LUFS.

Generated frames are written next to the scripts; they are not needed after assembly.
