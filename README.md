# Friday

A quiz app for your lectures. It works offline once installed, and it has no accounts, tracking or API charges.

## Put it on your iPhone

1. Create a free GitHub account if you don't have one, then make a new **public** repository called `friday`.
2. Choose **Add file > Upload files** and drag in everything from this folder. Commit the changes.
3. Go to **Settings > Pages**. Under "Branch" choose `main` and save. After a minute or two it shows your app's address.
4. Open that address in **Safari** on your iPhone, tap **Share**, then **Add to Home Screen**.
5. Open Friday from the Home Screen once while you still have internet. After that it works offline.

Add your quizzes in the Home Screen app, not in Safari. iPhones keep the two separate.

**Keep quiz files out of the repository.** It is public. Save them to the Files app and load them from the Add tab, so lecture material stays on your phone.

## Quiz files

Ask Claude for a file in this format. Each file holds one lecture, or a list of them in `"lectures"`.

```json
{
  "module": "Module name",
  "lecture": "Lecture 1: Title",
  "questions": [
    { "id": "q1", "type": "choice", "topic": "Topic", "q": "Question, with maths like $x^2$",
      "options": ["Wrong", "Right", "Wrong"], "answer": 1,
      "explain": "Why it is right", "ref": "Slide 4, 12:30" },
    { "id": "q2", "type": "number", "topic": "Topic", "q": "Question",
      "answer": 9.81, "tolerance": 0.01, "unit": "m/s^2", "explain": "Working" },
    { "id": "q3", "type": "recall", "topic": "Topic", "q": "Question",
      "answer": "The answer to compare yours with" }
  ]
}
```

- `answer` in a `choice` question is the position of the right option, counting from 0.
- Options are shuffled. Add `"fixed": true` to keep their order.
- `image` can hold a diagram as a `data:image/png;base64,...` string.
- Keep each `id` the same when you update a lecture, and your progress is kept.
- Write `\$` for a dollar sign that isn't maths.

## Updating the app

Upload the changed files and raise the version number at the top of `sw.js`. Close and reopen the app twice to get the new version.

## Credits

Scheduling: [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) (MIT). Equations: [KaTeX](https://katex.org) (MIT).
