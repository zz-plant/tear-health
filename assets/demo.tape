# Charm VHS tape for generating a 20-second terminal demo GIF/MP4
# Install VHS: brew install vhs
# Render:      vhs assets/demo.tape

Output assets/demo.gif
Set Shell "bash"
Set FontSize 15
Set Width 1100
Set Height 640
Set Padding 24
Set Theme "Builtin Dark"
Set TypingSpeed 35ms

Type "bun run demo"
Enter
Sleep 4s

Type "bun run src/cli/index.ts tear --invariant HC-01 --runs 1"
Enter
Sleep 3.5s

Type "bunx --bun tear test tear/consent-revocation.tear.ts"
Enter
Sleep 3.5s
