"""The executor with your own handlers: python3 app.py."""

import os
from typing import Any

import http_executor as executor
from http_executor import Job, Signal, UnrecoverableJobError


def count_words(job: Job, cancel: Signal) -> Any:
    data = job.data if isinstance(job.data, dict) else {}
    text = data.get("text")
    if not isinstance(text, str):
        # Wrong data stays wrong: fail for good, no retry.
        raise UnrecoverableJobError("data.text must be text")
    lines = text.splitlines()
    words = 0
    for number, line in enumerate(lines, start=1):
        if cancel.aborted:
            raise cancel.reason
        words += len(line.split())
        job.progress(round(100 * number / len(lines)))
    job.log(f"counted {len(lines)} lines")
    return {"lines": len(lines), "words": words}


# Added beside the folder's own, which its test kit runs.
executor.HANDLERS["count-words"] = count_words

if __name__ == "__main__":
    if os.environ.get("EXECUTOR_BINDING") == "tcp":
        # One session per worker: tcp_executor.py beside this file.
        import tcp_executor

        tcp_executor.serve()
    else:
        executor.serve()
