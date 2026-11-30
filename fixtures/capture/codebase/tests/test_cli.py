import pytest

from greet.cli import hello, main, shout


def test_hello_greets_by_name(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["hello", "Ada"]) == 0
    assert capsys.readouterr().out == "Hello, Ada!\n"


def test_hello_trims_the_name() -> None:
    assert hello("  Ada ") == "Hello, Ada!"


def test_hello_refuses_an_empty_name(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["hello", "  "]) == 1
    assert capsys.readouterr().err == "Error: the name is empty\n"


def test_shout_capitalises() -> None:
    assert shout("hi there") == "HI THERE!"


def test_a_command_is_required() -> None:
    with pytest.raises(SystemExit) as exit:
        main([])
    assert exit.value.code == 2
