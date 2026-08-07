package httpapi

import (
	"testing"
	"time"
)

func TestParseWindowDefaultsToADay(t *testing.T) {
	window, bucket, ok := parseWindow("")
	if !ok {
		t.Fatal("an empty window should fall back")
	}
	if window != 24*time.Hour {
		t.Fatalf("window = %s", window)
	}
	if bucket != "hour" {
		t.Fatalf("bucket = %q", bucket)
	}
}

func TestParseWindowReadsDurationsAndDays(t *testing.T) {
	cases := map[string]time.Duration{
		"30m": 30 * time.Minute,
		"1h":  time.Hour,
		"90m": 90 * time.Minute,
		"7d":  7 * 24 * time.Hour,
		"30D": 30 * 24 * time.Hour,
	}

	for input, want := range cases {
		window, _, ok := parseWindow(input)
		if !ok {
			t.Fatalf("%q was rejected", input)
		}
		if window != want {
			t.Fatalf("parseWindow(%q) = %s, want %s", input, window, want)
		}
	}
}

func TestParseWindowRejectsNonsenseAndOverlongRanges(t *testing.T) {
	for _, input := range []string{"yesterday", "0h", "-1h", "0d", "-3d", "365d", "abcd"} {
		if _, _, ok := parseWindow(input); ok {
			t.Fatalf("%q should have been rejected", input)
		}
	}
}

func TestParseWindowPicksASensibleBucket(t *testing.T) {
	cases := map[string]string{
		"30m": "minute",
		"2h":  "minute",
		"6h":  "hour",
		"7d":  "hour",
		"30d": "day",
	}

	for input, want := range cases {
		_, bucket, ok := parseWindow(input)
		if !ok {
			t.Fatalf("%q was rejected", input)
		}
		if bucket != want {
			t.Fatalf("parseWindow(%q) bucket = %q, want %q", input, bucket, want)
		}
	}
}

func TestBucketForBoundaries(t *testing.T) {
	if bucketFor(2*time.Hour) != "minute" {
		t.Fatal("two hours should bucket by minute")
	}
	if bucketFor(2*time.Hour+time.Second) != "hour" {
		t.Fatal("just over two hours should bucket by hour")
	}
	if bucketFor(7*24*time.Hour) != "hour" {
		t.Fatal("a week should bucket by hour")
	}
	if bucketFor(7*24*time.Hour+time.Second) != "day" {
		t.Fatal("over a week should bucket by day")
	}
}

func TestFormatWindow(t *testing.T) {
	if got := formatWindow(24 * time.Hour); got != "1d" {
		t.Fatalf("got %q", got)
	}
	if got := formatWindow(7 * 24 * time.Hour); got != "7d" {
		t.Fatalf("got %q", got)
	}
	if got := formatWindow(90 * time.Minute); got != "1h30m0s" {
		t.Fatalf("got %q", got)
	}
}
