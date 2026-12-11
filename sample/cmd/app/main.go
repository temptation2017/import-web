package main

import (
	"fmt"
	"example.com/demo/internal/store"
	httpx "example.com/demo/internal/http"
	"github.com/google/uuid"
)

func main() { fmt.Println(store.Name, httpx.Addr, uuid.New()) }
