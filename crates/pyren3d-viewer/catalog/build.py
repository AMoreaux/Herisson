"""Run with the original hygdata_v40.csv.gz as argument. See README.md."""
import csv
import gzip
import hashlib
import pathlib
import struct
import sys

source = pathlib.Path(sys.argv[1])
if hashlib.sha256(source.read_bytes()).hexdigest() != "8e3ff9e67445e558a759b117910850cff1b1d4d492f45f715c2ee2db3d869bac":
    raise ValueError("Expected the HYG 4.0 archive")
with gzip.open(source, "rt") as rows, pathlib.Path(__file__).with_name("stars.dat").open("wb") as out:
    for row in csv.DictReader(rows):
        if row["id"] != "0" and float(row["mag"]) <= 6.5:
            out.write(struct.pack("<4f", float(row["rarad"]), float(row["decrad"]),
                                  float(row["mag"]), float(row["ci"] or 0.45)))
