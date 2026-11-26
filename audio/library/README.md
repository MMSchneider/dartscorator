# Factory sound library

Put factory WAV files directly in this folder and commit them with the app. Use a lowercase `.wav` extension, a filename that starts with a letter or number, and a file size of at most 10 MB. Filenames can contain ASCII letters, numbers, spaces, dots, underscores, hyphens, and parentheses, with up to 80 characters before the extension.

Production Docker images include these sounds in new installations. They appear in **Settings → Sounds → Sound library** and can be assigned to any event. Users can replace or delete their installed copies. Existing sound volumes keep their contents on updates and reinstalls.
