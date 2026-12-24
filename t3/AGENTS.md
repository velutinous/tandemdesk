# Installing the tandemdesk look into T3 Code

Follow this when someone asks you to install these themes.

1. Ask two things, together, before you write anything. Skip a question they have already answered.
   - Which theme: Silverline (black and silver glass over engraved hills), Slate (flat, no picture), Daybreak (light), or all three.
   - Which gauge panels to restyle: Machine load (`load`), Context window (`context`), Usage limits (`limits`), all, or none.
2. Run the installer on the machine that runs T3 Code's server:

   ```sh
   npx github:velutinous/tandemdesk t3 --theme <silverline|slate|daybreak|all> --gauges <all|none|comma list>
   ```

   If you have the `t3_theme_read` tool, pass the folder it returns as `--dest <themesDir>`. Otherwise the installer uses `~/.t3/userdata/themes`, or `userdata/themes` under `T3CODE_HOME` when that is set.
3. Switch to the theme with `t3 theme set tandemdesk-<theme>`, or tell the person to pick it under Settings → Appearance.
4. Tell them the gauge panels are hidden by default: right-click the thread details card and tick Machine load, Context window and Usage limits.

You cannot see the result, so ask how it looks. Leave every other file in the themes folder alone. To undo, run the installer with `--remove` and switch to another theme.
