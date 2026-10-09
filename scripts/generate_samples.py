"""Render the SYNTHETIC sample receipt images + ground truth into data/samples/."""

from receipt_index.config import SAMPLES_DIR
from receipt_index.synthetic import write_samples

if __name__ == "__main__":
    for p in write_samples(SAMPLES_DIR):
        print("wrote", p)
