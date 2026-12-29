// A job handler of your own, beside the executor's files in src/.

private val SPACES = Regex("\\s+")

/** Counts the lines and words of a job's `text`. */
val countWords =
    Handler { job, signal ->
        val text =
            field(job.data, "text") as? String
                // Wrong data stays wrong: fail for good, no retry.
                ?: throw UnrecoverableJobError("data.text must be text")
        val lines = text.lines()
        var words = 0
        lines.forEachIndexed { index, line ->
            if (signal.aborted) throw signal.reason!!
            words += line.split(SPACES).count { it.isNotEmpty() }
            job.progress(Num.of(100 * (index + 1) / lines.size))
        }
        job.log("counted ${lines.size} lines")
        mapOf("lines" to Num.of(lines.size), "words" to Num.of(words))
    }
